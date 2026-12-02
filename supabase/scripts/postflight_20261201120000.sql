-- =====================================================================
-- TIKA — POSTFLIGHT for migration 20261201120000_booking_rules_hardening.sql
--
-- READ-ONLY. A single SELECT. Run it right after applying the migration
-- (and again after a rollback + re-apply). Every row must have ok = true.
-- Before the migration it stops with "function private.… does not exist":
-- that is expected (use the preflight then).
-- Compare Q12 with P16 of the preflight: no rows may have been lost.
-- =====================================================================

with
new_fn (fn) as (values
  ('public.get_reschedule_availability(uuid, date, time[])'),
  ('public.get_my_price_adjustments(uuid)'),
  ('public.list_my_cancelled_assignments()'),
  ('public.admin_adjust_booking_price(uuid, numeric, text, text)')
),
checks (id, check_name, expected, actual) as (
  select 'Q01', 'bookings.duration_minutes exists and is NOT NULL', '1',
         (select count(*) from information_schema.columns
           where table_schema = 'public' and table_name = 'bookings' and column_name = 'duration_minutes' and is_nullable = 'NO')::text
  union all
  select 'Q02', 'Duration CHECK constraints present', '2',
         (select count(*) from pg_constraint where conrelid = 'public.bookings'::regclass
           and conname in ('bookings_duration_minutes_range', 'bookings_duration_matches_schedule'))::text
  union all
  select 'Q03', 'booking_price_adjustments.customer_note exists', '1',
         (select count(*) from information_schema.columns
           where table_schema = 'public' and table_name = 'booking_price_adjustments' and column_name = 'customer_note')::text
  union all
  select 'Q04', 'Policies in schema public (17 - 1 replaced + 2 new)', '18',
         (select count(*) from pg_policies where schemaname = 'public')::text
  union all
  select 'Q05', 'New policies present', '2',
         (select count(*) from pg_policies where schemaname = 'public' and policyname in
           ('bookings: read own, assigned within window (staff), all (admin)',
            'services: inactive services in own or assigned bookings'))::text
  union all
  select 'Q06', 'Old bookings policy removed', '0',
         (select count(*) from pg_policies where schemaname = 'public'
           and policyname = 'bookings: read own, assigned (staff), all (admin)')::text
  union all
  select 'Q07', 'New RPCs exist and are executable by authenticated', '4',
         (select count(*) from new_fn where to_regprocedure(fn) is not null
           and has_function_privilege('authenticated', fn, 'execute'))::text
  union all
  select 'Q08', 'New RPCs NOT executable by anon', '0',
         (select count(*) from new_fn where to_regprocedure(fn) is not null
           and has_function_privilege('anon', fn, 'execute'))::text
  union all
  select 'Q09', 'Old 3-argument admin_adjust_booking_price removed', 'removed',
         case when to_regprocedure('public.admin_adjust_booking_price(uuid, numeric, text)') is null then 'removed' else 'present' end
  union all
  select 'Q10', 'Definer-only helpers have no grant for authenticated', '0',
         ((has_function_privilege('authenticated', 'private.earliest_new_booking_start()', 'execute'))::int
          + (has_function_privilege('authenticated', 'private.capacity_conflicts(integer)', 'execute'))::int)::text
  union all
  select 'Q11', 'Business constants: 24 h / 4 bookings / 10 pets / 7 days', '24:00:00 / 4 / 10 / 7 days',
         concat_ws(' / ', private.customer_min_lead_time()::text, private.max_active_bookings_per_customer(),
                   private.max_pets_per_customer(), private.staff_completed_visibility()::text)
  union all
  select 'Q12', 'Row counts: profiles / pets / bookings / history / adjustments / notes (= preflight P16)', 'see P16',
         concat_ws(' / ',
           (select count(*) from public.profiles), (select count(*) from public.pets), (select count(*) from public.bookings),
           (select count(*) from public.booking_status_history), (select count(*) from public.booking_price_adjustments),
           (select count(*) from public.booking_staff_notes))
  union all
  select 'Q13', 'Every booking has a duration matching its schedule', '0',
         (select count(*) from public.bookings
           where duration_minutes is null
              or extract(epoch from (scheduled_end - scheduled_start)) <> duration_minutes * 60)::text
)
select id, check_name, expected, actual,
       case when expected = 'see P16' then true else actual = expected end as ok
from checks
order by id;
