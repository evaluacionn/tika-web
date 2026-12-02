-- =====================================================================
-- TIKA — PREFLIGHT for migration 20261201120000_booking_rules_hardening.sql
--
-- READ-ONLY. A single SELECT: it changes nothing and takes no locks beyond
-- normal reads. Run it in the SQL Editor of the project that will receive
-- the migration (first tika-test, then the main project) right before
-- applying it.
--
-- Result: one row per check.
--   severity = BLOCKING -> ok must be true, otherwise DO NOT apply.
--   severity = INFO     -> review; it does not stop the migration.
-- Keep a copy of the result (Export -> CSV) with the backup.
-- =====================================================================

with
expected_fn (fn, hash) as (values
  ('private.bookings_before_write()',                                 '8596316b625c03207eaf7146cd0e129f'),
  ('private.pets_before_write()',                                     '08bccda6ab31e74a97ea26b8ed32ad93'),
  ('private.booking_capacity()',                                      '3a9ecad4211540ce1feb79f0d1781ffe'),
  ('private.is_assigned_staff(uuid)',                                 'a69215f044c904cc14ef99b794137c81'),
  ('private.staff_can_view_customer(uuid)',                           '00c261233bfc67b9ff3025e302f43a87'),
  ('private.staff_can_view_pet(uuid)',                                'b8dd40875d58ba3d7fd920cd09201e6b'),
  ('public.admin_update_user_access(uuid, public.app_role, boolean)', '5d49911c9265f86d49d20638a2078573'),
  ('public.admin_adjust_booking_price(uuid, numeric, text)',          '95297d00f46ae3b73bdbabf4c729a133'),
  ('public.get_slot_availability(text, date, time[])',                '7176a076002897ea782afcf71dce2797'),
  ('public.update_staff_notes(uuid, text)',                           'c1fcc7682dd71df4e494b7c147e33115')
),
fn_check as (
  select e.fn, e.hash,
         (select md5(btrim(regexp_replace(p.prosrc, '\s+', ' ', 'g'))) from pg_proc p where p.oid = to_regprocedure(e.fn)) as actual
  from expected_fn e
),
future as (
  select b.* from public.bookings b where b.status <> 'cancelled' and b.scheduled_end > now()
),
moments as (
  select distinct greatest(f.scheduled_start, now()) as at from future f
),
overbooked as (
  select m.at from moments m
  where (select count(*) from public.bookings o
         where o.status <> 'cancelled' and o.scheduled_start <= m.at and m.at < o.scheduled_end)
      > (select count(*) from public.profiles where role = 'staff' and is_active)
),
active_per_customer as (
  select b.customer_id, count(*) as n from public.bookings b
  where b.status in ('on_the_way', 'in_progress') or (b.status in ('pending', 'confirmed') and b.scheduled_end > now())
  group by b.customer_id
),
checks (id, severity, check_name, expected, actual) as (
  select 'P01', 'BLOCKING', 'Migration not applied yet (bookings.duration_minutes absent)', '0',
         (select count(*) from information_schema.columns
           where table_schema = 'public' and table_name = 'bookings' and column_name = 'duration_minutes')::text
  union all
  select 'P02', 'BLOCKING', 'booking_price_adjustments.customer_note absent', '0',
         (select count(*) from information_schema.columns
           where table_schema = 'public' and table_name = 'booking_price_adjustments' and column_name = 'customer_note')::text
  union all
  select 'P03', 'BLOCKING', 'New RPCs absent', '0',
         (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in
             ('get_reschedule_availability', 'get_my_price_adjustments', 'list_my_cancelled_assignments'))::text
  union all
  select 'P04', 'BLOCKING', 'Replaced functions identical to the initial migration (10)', '10',
         (select count(*) from fn_check where actual = hash)::text
           || coalesce(' — differ: ' || (select string_agg(fn, ', ') from fn_check where actual is distinct from hash), '')
  union all
  select 'P05', 'BLOCKING', 'Policy "bookings: read own, assigned (staff), all (admin)" present', '1',
         (select count(*) from pg_policies where schemaname = 'public' and tablename = 'bookings'
           and policyname = 'bookings: read own, assigned (staff), all (admin)')::text
  union all
  select 'P06', 'BLOCKING', 'Policies in schema public (initial migration)', '17',
         (select count(*) from pg_policies where schemaname = 'public')::text
  union all
  select 'P07', 'BLOCKING', 'Bookings that would break the new duration CHECKs (whole minutes, 15–480)', '0',
         (select count(*) from public.bookings b
           where extract(epoch from (b.scheduled_end - b.scheduled_start)) % 60 <> 0
              or extract(epoch from (b.scheduled_end - b.scheduled_start)) / 60 not between 15 and 480)::text
  union all
  select 'P08', 'INFO', 'Price adjustments rows (the new column starts as NULL)', 'any',
         (select count(*) from public.booking_price_adjustments)::text
  union all
  select 'P09', 'BLOCKING', 'Visits on the way / in progress right now (wait or close them first)', '0',
         (select count(*) from public.bookings where status in ('on_the_way', 'in_progress'))::text
  union all
  select 'P10', 'BLOCKING', 'Active groomers (0 = no new bookings at all after the migration)', '>= 1',
         (select count(*) from public.profiles where role = 'staff' and is_active)::text
  union all
  select 'P11', 'BLOCKING', 'Upcoming moments already over capacity (resolve before applying)', '0',
         (select count(*) from overbooked)::text
  union all
  select 'P12', 'INFO', 'Customers above 4 active bookings (kept; they cannot add more)', '0',
         (select count(*) from active_per_customer where n > 4)::text
  union all
  select 'P13', 'INFO', 'Owners above 10 pets (kept; they cannot add more)', '0',
         (select count(*) from (select owner_id from public.pets group by owner_id having count(*) > 10) t)::text
  union all
  select 'P14', 'BLOCKING', 'Inactive accounts with upcoming pending/confirmed bookings (not cancelled retroactively; resolve first)', '0',
         (select count(*) from future f join public.profiles p on p.id = f.customer_id
           where not p.is_active and f.status in ('pending', 'confirmed'))::text
  union all
  select 'P15', 'INFO', 'Upcoming bookings starting in less than 24 h (unaffected; customers cannot change them anyway)', 'any',
         (select count(*) from future where status in ('pending', 'confirmed') and scheduled_start < now() + interval '24 hours')::text
  union all
  select 'P16', 'INFO', 'Row counts for the backup check: profiles / pets / bookings / history / adjustments / notes', 'any',
         concat_ws(' / ',
           (select count(*) from public.profiles), (select count(*) from public.pets), (select count(*) from public.bookings),
           (select count(*) from public.booking_status_history), (select count(*) from public.booking_price_adjustments),
           (select count(*) from public.booking_staff_notes))
  union all
  select 'P17', 'INFO', 'Server version / time', 'any',
         current_setting('server_version') || ' / ' || to_char(now() at time zone 'America/New_York', 'YYYY-MM-DD HH24:MI') || ' Virginia'
)
select id, severity, check_name, expected, actual,
       case when expected in ('any') then true
            when expected = '>= 1' then actual::integer >= 1
            when id = 'P04' then actual = '10'
            else actual = expected end as ok
from checks
order by id;
