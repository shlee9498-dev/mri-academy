-- ============================================================================
-- 20261216_q1797397_payments_draft_and_reconcile.sql
-- q_1797397000000 + q_1797410000000 (4)
-- 결제 표준 등록 SQL 초안 (2건) + 12/15 150,000 vs 135,000 대조 조회 (수정 금지)
-- + G드컵(12/18 21:10) 등록계 미등록자 교차 조회 (읽기 전용)
--
-- ⚠️ 절대 안전선:
--   · 본 파일은 검토/승인용 초안이며 운영 DB에 실행하지 않았다.
--   · 3절(2026-12-15 150,000 vs 135,000 불일치 건)은 오너 확인 전까지
--     일체 수정 금지 — 읽기 전용 SELECT만 수록(UPDATE/DELETE 초안 미작성).
--   · 모든 스키마/제약조건은 mri-academy `supabase_admin_panel.sql` · `admin-panel.js` ·
--     `payment-received.cjs` · `consult-record.cjs` 정본 대조 완료.
-- ============================================================================

-- ============================================================================
-- [공통 사전 확인] 읽기 전용 스냅샷 및 환경 검증
-- ============================================================================
-- 1) 2026-12 월 마감 잠금 여부 확인 (released_at IS NULL 이면 잠김)
SELECT period, locked_at, released_at
  FROM public.period_locks
 WHERE period = '2026-12';

-- 2) 현태 트레이너 staff.id 조회
SELECT id, name, role, active
  FROM public.staff
 WHERE name ILIKE '%현태%'
 ORDER BY id;


-- ============================================================================
-- [건 1] 학생 #174 · 2026-12-16 11:39 토스뱅크 입금 300,000원 (복합 입금)
-- ============================================================================
-- 구성 내역:
--   - 주말 자유반 일요일만 (직강생가 199,000 − 50,000 오너 할인) = 149,000원
--   - 현태 레슨 30회 = 150,000원 (담당 현태 · 지급률 0.70 · lesson_enrollments 신규)
--   - 차액 1,000원 = 잔돈 처리 (오너 OK 2026-12-16 원문: 「잔돈으로둬」)
--   - 현금영수증 2026-12-16 발급 완료 (149,000원 · 150,000원)
--
-- ⚠️ 정산 과지급 방지 핵심 (admin-panel.js:244-272 computeStudent 실측 근거):
--   · computeStudent()는 `kind IN ('lesson','set') AND games > 0` 행의
--     `payBase(p) / p.games`로 판당 단가를 산출한다.
--   · 300,000원을 `kind='lesson', games=30` 단일 행으로 넣으면 판당 단가가
--     10,000원(정가 5,000원의 2배)으로 부풀어 현태 지급예정액이 +105,000원 과지급되고
--     빵다 순매출 6% 기준(kind='lesson')도 과다 산출된다.
--   · 따라서 §19f 정본 「통장 1줄 = deposit_ref 1개 묶음」 원칙에 따라 동일
--     `deposit_ref`('D20261216-01', 기존 번호 확인 후 증가)로 레슨행(150,000 / 30판)과
--     비레슨행(kind='etc', games=0, payout_rate=0)을 분리 등록해야
--     통장 합계(SUM(amount)=300,000)와 정산 단가(5,000원/판)가 동시에 일치한다.
--   · 참고: `POST /api/admin/payments`는 `deposit_ref`/`lesson_enrollment_id` 미지원,
--     `payments_kind_check` 허용값: lesson, course, consult, set, sales, etc, refund,
--     lesson_consult, lecture_consult, adjust (`supabase_admin_panel.sql:1100-1102`).
-- ----------------------------------------------------------------------------

-- [1-1] 사전 중복/대상 확인 (읽기 전용 SELECT)
SELECT id, name, discord_nick, trainer_id, status
  FROM public.students
 WHERE id = 174;

SELECT id, paid_at, amount, games, kind, payout_rate, deposit_ref, lesson_enrollment_id, memo
  FROM public.payments
 WHERE student_id = 174
   AND paid_at >= DATE '2026-12-15'
 ORDER BY paid_at DESC, id DESC;

SELECT DISTINCT deposit_ref
  FROM public.payments
 WHERE deposit_ref LIKE 'D20261216-%'
 ORDER BY deposit_ref;

-- [1-2] 표준 등록 SQL 초안 — 권장안 A (동일 deposit_ref 2행 묶음 · 오너 승인 후 실행)
--       ※ 아래 `v_deposit_ref`가 [1-1]에 이미 있으면 'D20261216-02' 등으로 순번 조정.
--       ※ 현금영수증(149,000 · 150,000) 1:1 행 분리를 원하면 [1-3] 대안 B(3행 묶음) 사용.
-- BEGIN;
--
-- WITH trainer_ref AS (
--   SELECT id AS trainer_id
--     FROM public.staff
--    WHERE name = '현태' AND active = true
--    ORDER BY id
--    LIMIT 1
-- ),
-- new_enrollment AS (
--   INSERT INTO public.lesson_enrollments (
--     student_id, trainer_id, games_total, started_on,
--     status, source, paid_amount, bonus_games, memo
--   )
--   SELECT 174,
--          t.trainer_id,
--          30,
--          DATE '2026-12-16',
--          'active',
--          'panel',
--          150000,
--          0,
--          '2026-12-16 11:39 토스뱅크 복합입금(300,000 중 레슨 150,000 · 현태 30회 · 지급 0.70)'
--     FROM trainer_ref t
--   RETURNING id AS enrollment_id
-- ),
-- pay_lesson AS (
--   INSERT INTO public.payments (
--     student_id, paid_at, amount, games, payout_rate, kind,
--     via_youtube, pay_channel, fee_amount, net_amount,
--     deposit_ref, lesson_enrollment_id, source, memo
--   )
--   SELECT 174,
--          DATE '2026-12-16',
--          150000,
--          30,
--          0.70,
--          'lesson',
--          false,
--          'transfer',
--          0,
--          150000,
--          'D20261216-01',
--          e.enrollment_id,
--          'manual',
--          '2026-12-16 11:39 토스뱅크 복합입금(300,000) 레슨분 · 담당 현태 30회(150,000) · 현금영수증 12/16 발급완료(150,000) · 1,000 잔돈 처리 · 오너 OK 12/16'
--     FROM new_enrollment e
--   RETURNING id, amount, games, kind, deposit_ref, lesson_enrollment_id
-- ),
-- pay_weekend_and_change AS (
--   INSERT INTO public.payments (
--     student_id, paid_at, amount, games, payout_rate, kind,
--     via_youtube, pay_channel, fee_amount, net_amount,
--     deposit_ref, lesson_enrollment_id, source, memo
--   )
--   VALUES (
--     174,
--     DATE '2026-12-16',
--     150000,
--     0,
--     0,
--     'etc',
--     false,
--     'transfer',
--     0,
--     150000,
--     'D20261216-01',
--     NULL,
--     'manual',
--     '2026-12-16 11:39 토스뱅크 복합입금(300,000) 주말 자유반 일요일만(직강생가 199,000-50,000 오너할인=149,000) + 1,000 잔돈 처리 · 오너 OK 12/16 · 현금영수증 12/16 발급완료(149,000)'
--   )
--   RETURNING id, amount, games, kind, deposit_ref, lesson_enrollment_id
-- )
-- SELECT * FROM pay_lesson
-- UNION ALL
-- SELECT * FROM pay_weekend_and_change;
--
-- -- 실행 직후 검증 (통장 1줄 합계 = 300,000 · 레슨 단가 = 5,000 확인 후 COMMIT):
-- -- SELECT deposit_ref, count(*) AS row_cnt, sum(amount) AS bank_sum,
-- --        sum(games) AS lesson_games
-- --   FROM public.payments
-- --  WHERE deposit_ref = 'D20261216-01'
-- --  GROUP BY deposit_ref;
--
-- COMMIT;

-- [1-3] 참고 대안 B (현금영수증 149,000 / 150,000 및 잔돈 1,000원 3행 1:1 분리 원할 시)
--       · 위 pay_weekend_and_change 150,000 1행 대신 아래 2행(모두 동일 deposit_ref='D20261216-01'):
--         - 행 2: amount=149000, games=0, payout_rate=0, kind='etc',
--                 memo='주말 자유반 일요일만(직강생가 199,000-50,000=149,000) · 현금영수증 12/16 발급완료(149,000)'
--         - 행 3: amount=1000, games=0, payout_rate=0, kind='etc',
--                 memo='2026-12-16 11:39 토스뱅크 300,000 입금 차액 · 1,000 잔돈 처리 · 오너 OK 12/16'


-- ============================================================================
-- [건 2] 2026-12-16 11:30 입금 20,000원 레벨테스트 · 13:00 상담 예정자
-- ============================================================================
-- 구성 내역:
--   - 2026-12-16 11:30 토스뱅크 입금 20,000원 (레벨테스트 단품)
--   - 2026-12-16 13:00 상담 예정자 (신규 · 학생 행 없으면 상담 흐름으로 생성)
--   - 현금영수증 자진발급 완료
--
-- ⚠️ 주의사항:
--   · 신규 상담 예정자는 `students.status = 'prospect'` (`supabase_admin_panel.sql:2975`)로
--     생성해 활성 수강생 로스터/잔여판수에서 제외하고 매출/상담 집계에만 포함시킨다.
--   · `payments.handler_id`는 실제 진행 트레이너가 확정되기 전(또는 오너 직접 진행)이면
--     반드시 `NULL` 유지 — 미확정/오너 건에 트레이너 ID를 넣으면 `admin-panel.js:380-392`
--     `aggregateConsults()`가 상담 가산(+15,000원)을 오지급한다.
-- ----------------------------------------------------------------------------

-- [2-1] 기존 학생/상담/통장알림/입금신청 선조회 (읽기 전용 SELECT — 중복 생성 방지)
SELECT id, bank_name, amount, depositor_name, deposited_at, matched_payment_id, raw_text
  FROM public.bank_alerts
 WHERE deposited_at >= TIMESTAMPTZ '2026-12-16 00:00:00+09:00'
   AND amount = 20000
 ORDER BY deposited_at DESC;

SELECT id, student_name, student_id, kind, consult_type, status, intake_state,
       depositor_name, scheduled_at, payment_id, memo
  FROM public.consults
 WHERE registered_at >= DATE '2026-12-14'
    OR (scheduled_at >= TIMESTAMPTZ '2026-12-16 00:00:00+09:00'
        AND scheduled_at < TIMESTAMPTZ '2026-12-17 00:00:00+09:00')
 ORDER BY id DESC;

SELECT id, name, discord_nick, status, created_at
  FROM public.students
 WHERE created_at >= TIMESTAMPTZ '2026-12-14 00:00:00+09:00'
 ORDER BY id DESC;

-- [2-2] 표준 경로 1 (권장 API 흐름 — `payment-received.cjs` §9.40)
--   POST /api/trainer-portal/payment-received
--   Body: {
--     "newStudent": { "name": "<입금자/신청자 실명>", "discordNick": "<디코닉 또는 null>" },
--     "productKey": "levelTest",
--     "paidOn": "2026-12-16"
--   }
--   → students(status='prospect') + payment_requests(kind='상담', amount=20000) 생성
--   → 오너 승인 시 §18d `payreq_apply` 트리거가 `payments(kind='consult', amount=20000, games=0)` 자동 생성

-- [2-3] 표준 경로 2 (SQL 원자 트랜잭션 초안 — 학생/상담 행이 모두 없을 때 · 오너 승인 후 실행)
--       ※ [2-1]에서 기존 student_id가 확인되면 `new_student` CTE를 생략하고 해당 student_id 사용.
--       ※ [2-1]에서 기존 consults 행(사이트/봇 신청분)이 확인되면 `consults` INSERT 대신
--         `UPDATE public.consults SET student_id=..., payment_id=..., paid_status='paid',
--         intake_state='confirmed', fee=20000, scheduled_at='2026-12-16 13:00:00+09:00' WHERE id=...` 사용.
-- BEGIN;
--
-- WITH new_student AS (
--   INSERT INTO public.students (name, discord_nick, status, note)
--   VALUES (
--     '<입금자/신청자 실명>',          -- [2-1] bank_alerts.depositor_name / consults.student_name 확인값 입력
--     NULL,                           -- 확인된 디코닉 있으면 기입
--     'prospect',
--     '2026-12-16 13:00 레벨테스트 상담 예정(신규 · 상담 흐름 생성)'
--   )
--   RETURNING id AS student_id, name AS student_name
-- ),
-- new_payment AS (
--   INSERT INTO public.payments (
--     student_id, paid_at, amount, games, payout_rate, kind,
--     via_youtube, pay_channel, fee_amount, net_amount,
--     source, handler_id, memo
--   )
--   SELECT s.student_id,
--          DATE '2026-12-16',
--          20000,
--          0,
--          0,
--          'consult',
--          false,
--          'transfer',
--          0,
--          20000,
--          'manual',
--          NULL,                      -- 오너 진행/미확정 시 NULL 유지 (트레이너 15,000원 오가산 방지)
--          '2026-12-16 11:30 토스뱅크 입금 20,000 · 레벨테스트(13:00 상담 예정) · 현금영수증 자진발급 완료'
--     FROM new_student s
--   RETURNING id AS payment_id, student_id
-- ),
-- new_consult AS (
--   INSERT INTO public.consults (
--     kind, consult_type, student_name, student_id,
--     registered_at, status, intake_state, charge_type,
--     fee, paid_status, payment_id, scheduled_at, memo
--   )
--   SELECT 'consult',
--          'level_test',
--          s.student_name,
--          s.student_id,
--          DATE '2026-12-16',
--          'pending',
--          'confirmed',
--          'paid',
--          20000,
--          'paid',
--          p.payment_id,
--          TIMESTAMPTZ '2026-12-16 13:00:00+09:00',
--          '2026-12-16 11:30 입금 20,000 확인 · 현금영수증 자진발급 완료 · 13:00 상담 예정'
--     FROM new_student s
--     JOIN new_payment p ON p.student_id = s.student_id
--   RETURNING id AS consult_id, student_id, payment_id, scheduled_at
-- )
-- SELECT * FROM new_consult;
--
-- COMMIT;


-- ============================================================================
-- [건 3] 2026-12-15 레슨 30P 장부 150,000 vs 통장 135,000 불일치 건
-- ⚠️ 대조표 확인 전용 (읽기 전용 SELECT ONLY — 오너 확인 전까지 수정 SQL 작성/실행 금지!)
-- ============================================================================
-- 추정 확인 포인트:
--   · 차액 15,000원 = 30회 수강권(150,000원) 이무리 유튜브 멤버십 첫 결제 10% 할인가(135,000원)와 정확히 일치.
--   · 아래 3개 읽기 전용 조회로 (1) 장부 원행 `payments` + `lesson_enrollments.paid_amount`,
--     (2) 통장 입금 알림 `bank_alerts`, (3) `payment_requests` 원 신청 금액을 대조한 뒤
--     오너 확인을 거쳐 후속 조치를 결정한다. (본 파일에 UPDATE/DELETE 없음)

-- [3-1] 2026-12-15 레슨 30회 또는 135,000/150,000 결제 원장 조회
SELECT p.id                    AS payment_id,
       p.student_id,
       s.name                  AS student_name,
       s.discord_nick,
       p.paid_at,
       p.kind,
       p.amount                AS ledger_amount,
       p.games,
       p.payout_rate,
       p.pay_channel,
       p.net_amount,
       p.lesson_enrollment_id,
       le.paid_amount          AS enrollment_paid_amount,
       le.games_total          AS enrollment_games_total,
       p.deposit_ref,
       p.voided_at,
       p.memo
  FROM public.payments p
  JOIN public.students s ON s.id = p.student_id
  LEFT JOIN public.lesson_enrollments le ON le.id = p.lesson_enrollment_id
 WHERE p.paid_at BETWEEN DATE '2026-12-14' AND DATE '2026-12-16'
   AND (p.games = 30 OR p.amount IN (135000, 150000))
 ORDER BY p.paid_at DESC, p.id DESC;

-- [3-2] 2026-12-15 통장 입금 알림 대조
SELECT id, bank_name, amount AS bank_amount, depositor_name, deposited_at,
       matched_payment_id, raw_text
  FROM public.bank_alerts
 WHERE deposited_at >= TIMESTAMPTZ '2026-12-15 00:00:00+09:00'
   AND deposited_at <  TIMESTAMPTZ '2026-12-16 00:00:00+09:00'
   AND amount IN (135000, 150000)
 ORDER BY deposited_at DESC;

-- [3-3] 2026-12-15 결제 신청 이력 대조
SELECT id, student_id, student_name, kind, games, amount AS req_amount,
       pay_channel, paid_on, status, payment_id, lesson_enrollment_id,
       depositor_name, created_at
  FROM public.payment_requests
 WHERE (paid_on = DATE '2026-12-15'
        OR (created_at >= TIMESTAMPTZ '2026-12-15 00:00:00+09:00'
            AND created_at < TIMESTAMPTZ '2026-12-16 00:00:00+09:00'))
   AND (games = 30 OR amount IN (135000, 150000))
 ORDER BY id DESC;


-- ============================================================================
-- [건 4] q_1797410 항목 (4) — G드컵(12/18 21:10) `/등록계` 본계정 대조용 읽기 전용 조회
-- ============================================================================
-- [4-1] 12/7 스냅샷 미등록 4명 + 45기 텟생 2명(`넓적부리황새`·`승이`) 현 시즌 등록계 재확인
SELECT discord_id, discord_name, platform, pubg_name, account_id,
       season, ownership_confirmed, verified_at, updated_at
  FROM public.clan_registry
 WHERE discord_id IN (
   '444839015125090304',  -- 준구 (상담DM) · …0304 (G)
   '470497327946399754',  -- 성희(hee2e18) · …9754 (I)
   '244750346864427009',  -- 넓적부리황새(황새) · …7009 (45기 병아리 테스트생)
   '414347141092212736'   -- 승이 · …2736 (45기 I 테스트생)
 )
 ORDER BY season DESC, discord_id;

-- [4-2] G드컵 시즌4 확정 팀원(`gdcup_apps.members`) vs `clan_registry` 최신 시즌 대조 (읽기 전용)
WITH latest_season AS (
  SELECT max(season) AS season FROM public.clan_registry
),
gdcup_members AS (
  SELECT a.id AS app_id,
         a.team_name,
         a.status,
         m->>'ign' AS member_ign,
         m->>'tier' AS member_tier
    FROM public.gdcup_apps a,
         LATERAL jsonb_array_elements(coalesce(a.members, '[]'::jsonb)) AS m
   WHERE a.season = 4
     AND a.status = 'confirmed'
)
SELECT gm.team_name,
       gm.member_ign,
       gm.member_tier,
       cr.discord_id,
       cr.discord_name,
       cr.platform,
       cr.pubg_name AS registered_ign,
       cr.ownership_confirmed,
       (cr.id IS NOT NULL) AS is_registered
  FROM gdcup_members gm
  CROSS JOIN latest_season ls
  LEFT JOIN public.clan_registry cr
    ON cr.season = ls.season
   AND lower(trim(cr.pubg_name)) = lower(trim(gm.member_ign))
 ORDER BY is_registered ASC, gm.team_name, gm.member_ign;
-- ============================================================================
