-- docs/slots-240min.sql 되돌리기. **오너가 허락한 뒤에만 실행한다.**
--
-- 먼저 할 일: lesson-lengths.cjs 의 GROUP_LENGTHS 에서 240 을 빼서 배포한다(안 그러면 4시간 칸 열기가 오류로 끝난다).
-- 이미 연 4시간 칸은 지우거나 줄이지 않는다. 240분 칸이 한 줄이라도 있으면(취소한 칸도 센다) 함수만 되돌리고
-- 길이 제약은 240 을 받는 채로 둔다. 그래도 새 4시간 칸은 함수가 막는다.
--
-- 실행 전 스냅샷(기대: 6ff1938f003f6f899da0dd7f49186938 · 2572)
-- select md5(replace(prosrc, E'\r', '')), length(replace(prosrc, E'\r', '')) from pg_proc where oid = 'public.open_trainer_slots(bigint,timestamptz,int,text,int)'::regprocedure;
-- select pg_get_constraintdef(oid) from pg_constraint where conname = 'chk_trainer_slots_duration';
-- select duration_min, count(*) from public.trainer_slots group by 1 order by 1;

begin;
set local lock_timeout = '5s';

do $$
declare v text;
begin
  select md5(replace(prosrc, E'\r', '')) into v from pg_proc where oid = to_regprocedure('public.open_trainer_slots(bigint,timestamptz,int,text,int)');
  if v is null or v not in ('6ff1938f003f6f899da0dd7f49186938', '3614cad512ca784415a1170a0e9ea14c') then
    raise exception 'open_trainer_slots 가 아는 모양이 아니라 멈췄다 (지금 %)', coalesce(v, '없음');
  end if;
end $$;

create or replace function public.open_trainer_slots(
  p_trainer_id  bigint,
  p_start       timestamptz,
  p_span_min    int,
  p_lesson_type text,
  p_capacity    int default 1
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_one   boolean;
  v_n     int;
  v_cap   int;
  v_first bigint;
begin
  if p_trainer_id is null or p_start is null or p_span_min is null then
    return jsonb_build_object('error','invalid_body');
  end if;
  if p_lesson_type not in ('personal','spectate','participate','consult') then
    return jsonb_build_object('error','invalid_body');
  end if;
  if p_span_min < 30 or p_span_min % 30 <> 0 then
    return jsonb_build_object('error','invalid_body');
  end if;
  -- 30분 격자에 맞아야 개인 연속칸 계산(book_slot)이 성립한다.
  if (extract(epoch from p_start)::bigint % 1800) <> 0 then
    return jsonb_build_object('error','invalid_body');
  end if;

  v_one := p_lesson_type <> 'personal';
  if v_one then
    if p_span_min not in (30,60,90,120,150,180) then return jsonb_build_object('error','invalid_body'); end if;
  else
    if p_span_min > 1440 then return jsonb_build_object('error','invalid_body'); end if;  -- 1회 24시간
  end if;

  -- 개인·상담은 정원이 구조적으로 1이다(§25 · 오너 지시 2026-09-10).
  v_cap := case when p_lesson_type in ('personal','consult') then 1 else coalesce(p_capacity, 1) end;
  if v_cap < 1 or v_cap > 8 then return jsonb_build_object('error','invalid_body'); end if;

  -- 트레이너 단위 직렬화. 겹침 조회와 insert 사이에 다른 요청이 끼면 90분 그룹과
  -- 30분 개인이 같은 시간에 둘 다 생긴다(유니크는 slot_start 만 본다).
  perform pg_advisory_xact_lock(p_trainer_id);

  if exists (
    select 1 from trainer_slots
     where trainer_id = p_trainer_id
       and status <> 'cancelled'
       and tstzrange(slot_start, slot_start + make_interval(mins => duration_min), '[)')
           && tstzrange(p_start,  p_start  + make_interval(mins => p_span_min),  '[)')
  ) then
    return jsonb_build_object('error','slot_taken');
  end if;

  if v_one then
    insert into trainer_slots (trainer_id, slot_start, lesson_type, capacity, status, duration_min)
      values (p_trainer_id, p_start, p_lesson_type, v_cap, 'open', p_span_min)
      returning id into v_first;
    return jsonb_build_object('created', 1, 'firstId', v_first, 'durationMin', p_span_min);
  end if;

  v_n := p_span_min / 30;
  with ins as (
    insert into trainer_slots (trainer_id, slot_start, lesson_type, capacity, status, duration_min)
    select p_trainer_id, p_start + make_interval(mins => 30 * (g - 1)),
           p_lesson_type, v_cap, 'open', 30
      from generate_series(1, v_n) as g
    returning id
  )
  select min(id) into v_first from ins;
  return jsonb_build_object('created', v_n, 'firstId', v_first, 'durationMin', 30);

exception
  when unique_violation then return jsonb_build_object('error','slot_taken');
end;
$$;

do $$
declare v_n int;
begin
  lock table public.trainer_slots in share row exclusive mode;
  select count(*) into v_n from public.trainer_slots where duration_min = 240;
  if v_n > 0 then
    raise notice '240분 칸이 %개 있어 길이 제약은 그대로 뒀다', v_n;
  else
    alter table public.trainer_slots drop constraint if exists chk_trainer_slots_duration;
    alter table public.trainer_slots add constraint chk_trainer_slots_duration
      check (duration_min in (30, 60, 90, 120, 150, 180));
  end if;
end $$;

commit;
notify pgrst, 'reload schema';

-- 실행 뒤 확인(기대: 3614cad512ca784415a1170a0e9ea14c · 2568 / 240 칸이 없었으면 180 까지)
-- select md5(replace(prosrc, E'\r', '')), length(replace(prosrc, E'\r', '')) from pg_proc where oid = 'public.open_trainer_slots(bigint,timestamptz,int,text,int)'::regprocedure;
-- select pg_get_constraintdef(oid) from pg_constraint where conname = 'chk_trainer_slots_duration';
-- select duration_min, count(*) from public.trainer_slots group by 1 order by 1;
