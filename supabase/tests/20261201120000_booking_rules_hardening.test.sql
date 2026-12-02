-- =====================================================================
-- TIKA — Tests for migration 20261201120000_booking_rules_hardening.sql
--
-- Runs on a database where BOTH migrations are applied:
--   * locally:  node supabase/tests/run-local.mjs      (see README.md)
--   * isolated Supabase TEST project: paste into SQL Editor and Run
--
-- NEVER LEAVES DATA BEHIND. Everything runs in one transaction that always
-- ends with an error, which rolls everything back:
--   success -> ERROR: TIKA_TESTS_PASSED (<n> checks) ...
--   failure -> ERROR: TIKA_TEST_FAILED [<id>] ...
-- It still takes table locks for a few seconds: run it on the test
-- project only, never on the main project.
--
-- Users are simulated the way PostgREST does it: SET ROLE authenticated /
-- anon plus request.jwt.claims. Concurrency (two sessions at once) cannot
-- be tested from a single session: see supabase/tests/api/.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- Helpers (temporary: they disappear with the session)
-- ---------------------------------------------------------------------

create temp table t_ids (k text primary key, id uuid not null);
create temp table t_checks (n bigint generated always as identity, label text);
grant select on t_ids to authenticated, anon;
grant insert on t_checks to authenticated, anon;

create function pg_temp.id(p_key text) returns uuid language sql stable
as $$ select id from t_ids where k = p_key $$;

create function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
end $$;

create function pg_temp.login_anon() returns void language plpgsql as $$
begin
  perform set_config('role', 'anon', true);
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
end $$;

create function pg_temp.logout() returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
end $$;

create function pg_temp.ok(p_condition boolean, p_label text) returns void language plpgsql as $$
begin
  if p_condition is not true then
    raise exception 'TIKA_TEST_FAILED [%]', p_label;
  end if;
  insert into t_checks (label) values (p_label);
end $$;

-- Runs p_sql and expects an error whose message matches p_pattern.
create function pg_temp.err(p_sql text, p_pattern text, p_label text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm !~* p_pattern then
      raise exception 'TIKA_TEST_FAILED [%] wrong error: %', p_label, sqlerrm;
    end if;
    insert into t_checks (label) values (p_label);
    return;
  end;
  raise exception 'TIKA_TEST_FAILED [%] no error (expected /%/)', p_label, p_pattern;
end $$;

-- Virginia calendar date N days from today.
create function pg_temp.va_date(p_days integer) returns date language sql stable
as $$ select (now() at time zone 'America/New_York')::date + p_days $$;

-- Customer booking through the public RPC; returns the booking id.
create function pg_temp.book(p_user uuid, p_pet uuid, p_slug text, p_days integer, p_time time)
returns uuid language plpgsql as $$
declare v uuid;
begin
  perform pg_temp.login(p_user);
  select (public.create_booking(p_pet, p_slug, pg_temp.va_date(p_days), p_time, '1 Test St, Richmond', '23219')).id into v;
  perform pg_temp.logout();
  return v;
end $$;

create function pg_temp.assign(p_booking uuid, p_staff uuid) returns void language plpgsql as $$
begin
  perform pg_temp.login(pg_temp.id('admin'));
  perform public.assign_booking(p_booking, p_staff);
  perform pg_temp.logout();
end $$;

-- "Time travel": moves a booking and sets its status directly, with the
-- booking triggers disabled (owner only, rolled back with the test).
create function pg_temp.travel(p_booking uuid, p_start timestamptz, p_status public.booking_status)
returns void language plpgsql as $$
begin
  alter table public.bookings disable trigger user;
  update public.bookings
     set scheduled_start = p_start,
         scheduled_end   = p_start + make_interval(mins => duration_minutes),
         status          = p_status,
         cancelled_at    = case when p_status = 'cancelled' then coalesce(cancelled_at, now()) end
   where id = p_booking;
  alter table public.bookings enable trigger user;
end $$;

-- ---------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------

insert into t_ids values
  ('admin',  'a0000000-0000-4000-8000-000000000001'),
  ('staff1', 'a0000000-0000-4000-8000-000000000011'),
  ('staff2', 'a0000000-0000-4000-8000-000000000012'),
  ('c1',     'a0000000-0000-4000-8000-000000000021'),
  ('c2',     'a0000000-0000-4000-8000-000000000022'),
  ('c3',     'a0000000-0000-4000-8000-000000000023');

insert into auth.users (id, email, raw_user_meta_data)
select id, k || '@tika-tests.invalid', json_build_object('full_name', 'Test ' || k)::jsonb
from t_ids;

update public.profiles p
   set phone = '(555) 010-0000',
       role  = case when t.k = 'admin' then 'admin'::public.app_role
                    when t.k like 'staff%' then 'staff'::public.app_role
                    else 'customer'::public.app_role end
  from t_ids t
 where p.id = t.id;

-- Only the two test groomers count towards capacity during the test.
update public.profiles set is_active = false
 where role = 'staff' and id not in (pg_temp.id('staff1'), pg_temp.id('staff2'));

insert into public.pets (owner_id, name, size)
values (pg_temp.id('c1'), 'Pet C1', 'small'),
       (pg_temp.id('c2'), 'Pet C2', 'medium'),
       (pg_temp.id('c3'), 'Pet C3', 'large');
insert into t_ids select 'p1', id from public.pets where owner_id = pg_temp.id('c1');
insert into t_ids select 'p2', id from public.pets where owner_id = pg_temp.id('c2');
insert into t_ids select 'p3', id from public.pets where owner_id = pg_temp.id('c3');

insert into public.services (slug, name, price, duration_minutes)
values ('tika-test-service', 'Test Service', 70, 90);
insert into t_ids select 'svc', id from public.services where slug = 'tika-test-service';

-- ---------------------------------------------------------------------
-- S. Structure and privileges
-- ---------------------------------------------------------------------

select pg_temp.ok(exists (select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'bookings' and column_name = 'duration_minutes' and is_nullable = 'NO'), 'S1 duration_minutes not null');
select pg_temp.ok((select count(*) from pg_policies where schemaname = 'public') = 18, 'S2 17 original - 1 replaced + 2 new policies');
select pg_temp.ok(not has_function_privilege('anon', 'public.get_reschedule_availability(uuid, date, time[])', 'execute')
              and not has_function_privilege('anon', 'public.get_my_price_adjustments(uuid)', 'execute')
              and not has_function_privilege('anon', 'public.list_my_cancelled_assignments()', 'execute')
              and not has_function_privilege('anon', 'public.admin_adjust_booking_price(uuid, numeric, text, text)', 'execute'),
              'S3 anon cannot execute the new RPCs');
select pg_temp.ok(has_function_privilege('authenticated', 'public.get_reschedule_availability(uuid, date, time[])', 'execute')
              and has_function_privilege('authenticated', 'public.get_my_price_adjustments(uuid)', 'execute')
              and has_function_privilege('authenticated', 'public.list_my_cancelled_assignments()', 'execute')
              and has_function_privilege('anon', 'public.get_slot_availability(text, date, time[])', 'execute'),
              'S4 expected EXECUTE grants');
select pg_temp.ok(to_regprocedure('public.admin_adjust_booking_price(uuid, numeric, text)') is null, 'S5 old 3-argument overload removed');
select pg_temp.ok(not has_function_privilege('authenticated', 'private.earliest_new_booking_start()', 'execute')
              and not has_function_privilege('authenticated', 'private.capacity_conflicts(integer)', 'execute'), 'S6 definer-only helpers not granted');
select pg_temp.ok(not exists (
  select 1 from information_schema.column_privileges
  where table_schema = 'public' and table_name = 'bookings' and column_name = 'duration_minutes'
    and grantee in ('anon', 'authenticated') and privilege_type in ('INSERT', 'UPDATE')), 'S7 duration_minutes not writable by API roles');

-- ---------------------------------------------------------------------
-- B4. 24 h notice for customers, admins exempt, availability respects it
-- ---------------------------------------------------------------------

-- First valid half-hour start (60-min service) less than 24 h away.
create temp table t_near as
select ts from generate_series(date_trunc('hour', now()) + interval '2 hours',
                               now() + interval '22 hours', interval '30 minutes') ts
where private.is_within_business_hours(ts, ts + interval '60 minutes')
order by ts limit 1;
grant select on t_near to authenticated, anon;

select pg_temp.ok((select count(*) from t_near) = 1, 'B4.0 found a slot inside the 24 h window');

select pg_temp.login(pg_temp.id('c3'));
select pg_temp.err(format('select public.create_booking(%L, %L, %L, %L, %L, %L)',
    pg_temp.id('p3'), 'essential-bath', (ts at time zone 'America/New_York')::date,
    (ts at time zone 'America/New_York')::time, '1 Test St', '23219'),
  'at least 24 hours in advance', 'B4.1 customer cannot book inside 24 h')
from t_near;
select pg_temp.ok((select available from public.get_slot_availability('essential-bath',
    (select (ts at time zone 'America/New_York')::date from t_near),
    array[(select (ts at time zone 'America/New_York')::time from t_near)])) is false, 'B4.2 slot hidden for customers');
select pg_temp.ok((select available from public.get_slot_availability('essential-bath', pg_temp.va_date(30), array['09:00'::time])),
  'B4.3 slot 30 days ahead available for customers');
select pg_temp.logout();

select pg_temp.login_anon();
select pg_temp.ok((select available from public.get_slot_availability('essential-bath',
    (select (ts at time zone 'America/New_York')::date from t_near),
    array[(select (ts at time zone 'America/New_York')::time from t_near)])) is false, 'B4.4 slot hidden for visitors');
select pg_temp.logout();

select pg_temp.login(pg_temp.id('admin'));
select pg_temp.ok((select available from public.get_slot_availability('essential-bath',
    (select (ts at time zone 'America/New_York')::date from t_near),
    array[(select (ts at time zone 'America/New_York')::time from t_near)])), 'B4.5 slot visible for admins');
insert into public.bookings (customer_id, pet_id, service_id, scheduled_start, address_line, zip)
select pg_temp.id('c3'), pg_temp.id('p3'), (select id from public.services where slug = 'essential-bath'), ts, '1 Test St', '23219'
from t_near;
select pg_temp.logout();
select pg_temp.ok(exists (select 1 from public.bookings
  where customer_id = pg_temp.id('c3') and scheduled_start = (select ts from t_near)), 'B4.6 admin can book inside 24 h');

-- ---------------------------------------------------------------------
-- B1. At most 4 active bookings per customer
-- ---------------------------------------------------------------------

insert into t_ids values ('b1', pg_temp.book(pg_temp.id('c1'), pg_temp.id('p1'), 'essential-bath', 10, '09:00'));
insert into t_ids values ('bA', pg_temp.book(pg_temp.id('c1'), pg_temp.id('p1'), 'essential-bath', 11, '09:00'));
insert into t_ids values ('bC', pg_temp.book(pg_temp.id('c1'), pg_temp.id('p1'), 'essential-bath', 12, '09:00'));
insert into t_ids values ('b4', pg_temp.book(pg_temp.id('c1'), pg_temp.id('p1'), 'essential-bath', 13, '09:00'));

select pg_temp.ok((select duration_minutes from public.bookings where id = pg_temp.id('b1')) = 60, 'B7.1 duration copied from the catalog');

select pg_temp.login(pg_temp.id('c1'));
select pg_temp.err(format('select public.create_booking(%L, %L, %L, %L, %L, %L)',
    pg_temp.id('p1'), 'essential-bath', pg_temp.va_date(14), '09:00', '1 Test St', '23219'),
  'up to 4 active bookings', 'B1.1 fifth active booking refused');
select public.cancel_booking(pg_temp.id('b4'), 'test');
select pg_temp.logout();

insert into t_ids values ('b5', pg_temp.book(pg_temp.id('c1'), pg_temp.id('p1'), 'essential-bath', 14, '09:00'));
select pg_temp.ok(pg_temp.id('b5') is not null, 'B1.2 cancelled bookings do not count');

select pg_temp.login(pg_temp.id('admin'));
select pg_temp.err(format($q$insert into public.bookings (customer_id, pet_id, service_id, scheduled_start, address_line, zip)
    values (%L, %L, (select id from public.services where slug = 'essential-bath'), %L, '1 Test St', '23219')$q$,
    pg_temp.id('c1'), pg_temp.id('p1'), (pg_temp.va_date(15) + time '09:00') at time zone 'America/New_York'),
  'up to 4 active bookings', 'B1.3 the limit also applies to admins');
select pg_temp.logout();

-- ---------------------------------------------------------------------
-- B1. At most 10 pets per customer
-- ---------------------------------------------------------------------

select pg_temp.login(pg_temp.id('c2'));
insert into public.pets (name, size) select 'Extra ' || g, 'small' from generate_series(2, 10) g;
select pg_temp.ok((select count(*) from public.pets where owner_id = pg_temp.id('c2')) = 10, 'B1.4 ten pets allowed');
select pg_temp.err($q$insert into public.pets (name, size) values ('Eleventh', 'small')$q$, 'up to 10 pets', 'B1.5 eleventh pet refused');
select pg_temp.logout();

-- ---------------------------------------------------------------------
-- Reschedule availability (own slot, other customers, capacity)
-- ---------------------------------------------------------------------

insert into t_ids values ('b2', pg_temp.book(pg_temp.id('c2'), pg_temp.id('p2'), 'essential-bath', 10, '09:00'));

select pg_temp.login(pg_temp.id('c3'));
select pg_temp.ok((select available from public.get_slot_availability('essential-bath', pg_temp.va_date(10), array['09:00'::time])) is false,
  'R1 slot full for a new booking (2 bookings, 2 groomers)');
select pg_temp.logout();

select pg_temp.login(pg_temp.id('c1'));
select pg_temp.ok((select available from public.get_reschedule_availability(pg_temp.id('b1'), pg_temp.va_date(10), array['09:00'::time])),
  'R2 own slot counts as free when rescheduling');
select pg_temp.logout();

select pg_temp.login(pg_temp.id('c2'));
select pg_temp.err(format('select * from public.get_reschedule_availability(%L, %L, %L)', pg_temp.id('b1'), pg_temp.va_date(10), '{09:00}'),
  'Booking not found', 'R3 cannot query another customer''s booking');
select pg_temp.logout();

-- ---------------------------------------------------------------------
-- B5. No active groomers -> no bookings
-- ---------------------------------------------------------------------

update public.profiles set is_active = false where id in (pg_temp.id('staff1'), pg_temp.id('staff2'));
select pg_temp.login(pg_temp.id('c3'));
select pg_temp.err(format('select public.create_booking(%L, %L, %L, %L, %L, %L)',
    pg_temp.id('p3'), 'essential-bath', pg_temp.va_date(30), '09:00', '1 Test St', '23219'),
  'not accepting bookings', 'B5.1 booking refused without groomers');
select pg_temp.ok(not exists (select 1 from public.get_slot_availability('essential-bath', pg_temp.va_date(30), array['09:00'::time, '13:00'::time]) where available),
  'B5.2 no slot offered without groomers');
select pg_temp.logout();
update public.profiles set is_active = true where id in (pg_temp.id('staff1'), pg_temp.id('staff2'));

-- ---------------------------------------------------------------------
-- B3 / B7. Deactivated service: still reschedulable, duration kept,
-- readable only by its customer, never back in the catalog
-- ---------------------------------------------------------------------

insert into t_ids values ('bS', pg_temp.book(pg_temp.id('c3'), pg_temp.id('p3'), 'tika-test-service', 20, '09:00'));
update public.services set is_active = false, duration_minutes = 30 where id = pg_temp.id('svc');

select pg_temp.login(pg_temp.id('c3'));
select pg_temp.ok((select available from public.get_reschedule_availability(pg_temp.id('bS'), pg_temp.va_date(21), array['09:00'::time])),
  'B3.1 availability works for a deactivated service');
select public.reschedule_booking(pg_temp.id('bS'), pg_temp.va_date(21), '09:00');
select pg_temp.ok((select duration_minutes = 90 and scheduled_end - scheduled_start = interval '90 minutes'
                   from public.bookings where id = pg_temp.id('bS')), 'B3.2/B7.2 rescheduled, booked duration kept');
select pg_temp.ok((select s.name from public.bookings b join public.services s on s.id = b.service_id where b.id = pg_temp.id('bS')) = 'Test Service',
  'B3.3 customer can read the inactive service of their booking');
select pg_temp.ok(not exists (select 1 from public.services where is_active and id = pg_temp.id('svc')), 'B3.4 not part of the active catalog');
select pg_temp.err(format('select public.create_booking(%L, %L, %L, %L, %L, %L)',
    pg_temp.id('p3'), 'tika-test-service', pg_temp.va_date(25), '09:00', '1 Test St', '23219'),
  'Service not available', 'B3.5 cannot create new bookings of it');
select pg_temp.logout();

select pg_temp.login(pg_temp.id('c2'));
select pg_temp.ok(not exists (select 1 from public.services where id = pg_temp.id('svc')), 'B3.6 invisible to other customers');
select pg_temp.logout();
select pg_temp.login_anon();
select pg_temp.ok(not exists (select 1 from public.services where id = pg_temp.id('svc')), 'B3.7 invisible to visitors');
select pg_temp.logout();

-- ---------------------------------------------------------------------
-- U2. Price adjustments: internal reason vs customer note
-- ---------------------------------------------------------------------

select pg_temp.login(pg_temp.id('admin'));
select public.admin_adjust_booking_price(pg_temp.id('b1'), 60, 'Size surcharge');
select public.admin_adjust_booking_price(pg_temp.id('b1'), 75, 'Matted coat (internal)', 'Extra time for a matted coat');
select pg_temp.err(format('select public.admin_adjust_booking_price(%L, 80, %L, %L)', pg_temp.id('b1'), 'Another reason', 'abc'),
  'between 5 and 300', 'U2.1 customer note length validated');
select pg_temp.logout();

select pg_temp.login(pg_temp.id('c1'));
select pg_temp.ok((select count(*) from public.get_my_price_adjustments(pg_temp.id('b1'))) = 2, 'U2.2 customer sees both adjustments');
select pg_temp.ok((select customer_note from public.get_my_price_adjustments(pg_temp.id('b1')) where new_price = 75) = 'Extra time for a matted coat',
  'U2.3 customer note returned');
select pg_temp.ok((select customer_note from public.get_my_price_adjustments(pg_temp.id('b1')) where new_price = 60) is null,
  'U2.4 three-argument call (current frontend) still works, no note');
select pg_temp.ok(pg_get_function_result('public.get_my_price_adjustments(uuid)'::regprocedure) !~* 'reason|adjusted_by',
  'U2.5 internal reason and author never returned');
select pg_temp.ok(not exists (select 1 from public.booking_price_adjustments), 'U2.6 audit table still admin-only');
select pg_temp.logout();

select pg_temp.login(pg_temp.id('c2'));
select pg_temp.ok(not exists (select 1 from public.get_my_price_adjustments(pg_temp.id('b1'))), 'U2.7 nothing for other customers');
select pg_temp.logout();

-- ---------------------------------------------------------------------
-- B8. Staff visibility window (bookings, profiles, pets, notes, history)
-- ---------------------------------------------------------------------

-- bA (c1): assigned to staff1, notes written, then completed 8 days ago.
select pg_temp.assign(pg_temp.id('bA'), pg_temp.id('staff1'));
select pg_temp.login(pg_temp.id('staff1'));
select public.update_staff_notes(pg_temp.id('bA'), 'Old visit note');
select pg_temp.ok(exists (select 1 from public.bookings where id = pg_temp.id('bA')), 'B8.1 assigned confirmed booking visible');
select pg_temp.logout();
select pg_temp.travel(pg_temp.id('bA'), date_trunc('hour', now()) - interval '8 days', 'completed');

-- b2 (c2): assigned to staff1, completed 2 days ago.
select pg_temp.assign(pg_temp.id('b2'), pg_temp.id('staff1'));
select pg_temp.travel(pg_temp.id('b2'), date_trunc('hour', now()) - interval '2 days', 'completed');

select pg_temp.login(pg_temp.id('staff1'));
select pg_temp.ok(not exists (select 1 from public.bookings where id = pg_temp.id('bA')), 'B8.2 completed > 7 days: booking hidden');
select pg_temp.ok(not exists (select 1 from public.profiles where id = pg_temp.id('c1')), 'B8.3 ... customer profile hidden');
select pg_temp.ok(not exists (select 1 from public.pets where id = pg_temp.id('p1')), 'B8.4 ... pet hidden');
select pg_temp.ok(not exists (select 1 from public.booking_staff_notes where booking_id = pg_temp.id('bA')), 'B8.5 ... internal notes hidden');
select pg_temp.ok(not exists (select 1 from public.booking_status_history where booking_id = pg_temp.id('bA')), 'B8.6 ... status history hidden');
select pg_temp.err(format('select public.update_staff_notes(%L, %L)', pg_temp.id('bA'), 'late'), 'Booking not found', 'B8.7 ... notes no longer writable');
select pg_temp.ok(exists (select 1 from public.bookings where id = pg_temp.id('b2')), 'B8.8 completed 2 days ago: booking visible');
select pg_temp.ok(exists (select 1 from public.profiles where id = pg_temp.id('c2'))
              and exists (select 1 from public.pets where id = pg_temp.id('p2')), 'B8.9 ... with its customer and pet');
select pg_temp.logout();

select pg_temp.login(pg_temp.id('admin'));
select pg_temp.ok(exists (select 1 from public.booking_staff_notes where booking_id = pg_temp.id('bA')), 'B8.10 admin keeps full access');
select pg_temp.logout();

-- bC (c1): assigned to staff2, notes written, then cancelled by the customer.
select pg_temp.assign(pg_temp.id('bC'), pg_temp.id('staff2'));
select pg_temp.login(pg_temp.id('staff2'));
select public.update_staff_notes(pg_temp.id('bC'), 'Note before cancellation');
select pg_temp.logout();
select pg_temp.login(pg_temp.id('c1'));
select public.cancel_booking(pg_temp.id('bC'), 'Change of plans');
select pg_temp.logout();

select pg_temp.login(pg_temp.id('staff2'));
select pg_temp.ok(not exists (select 1 from public.bookings where id = pg_temp.id('bC')), 'B8.11 cancelled: no direct row (address, notes)');
select pg_temp.ok(not exists (select 1 from public.profiles where id = pg_temp.id('c1')), 'B8.12 cancelled: customer profile hidden');
select pg_temp.ok(not exists (select 1 from public.pets where id = pg_temp.id('p1')), 'B8.13 cancelled: pet hidden');
select pg_temp.ok(not exists (select 1 from public.booking_staff_notes where booking_id = pg_temp.id('bC')), 'B8.14 cancelled: notes hidden');
select pg_temp.ok(not exists (select 1 from public.booking_status_history where booking_id = pg_temp.id('bC')), 'B8.15 cancelled: history hidden');
select pg_temp.ok((select count(*) from public.list_my_cancelled_assignments() where booking_id = pg_temp.id('bC')) = 1,
  'B8.16 cancellation listed until the planned date');
select pg_temp.ok(pg_get_function_result('public.list_my_cancelled_assignments()'::regprocedure)
  = 'TABLE(booking_id uuid, booking_code text, service_name text, scheduled_start timestamp with time zone, scheduled_end timestamp with time zone, cancelled_at timestamp with time zone)',
  'B8.17 cancellation list has no personal columns');
select pg_temp.logout();

select pg_temp.login(pg_temp.id('staff1'));
select pg_temp.ok(not exists (select 1 from public.list_my_cancelled_assignments() where booking_id = pg_temp.id('bC')), 'B8.18 other groomers do not see it');
select pg_temp.logout();

select pg_temp.travel(pg_temp.id('bC'), date_trunc('hour', now()) - interval '1 day', 'cancelled');
select pg_temp.login(pg_temp.id('staff2'));
select pg_temp.ok(not exists (select 1 from public.list_my_cancelled_assignments()), 'B8.19 gone after the planned date');
select pg_temp.logout();

-- ---------------------------------------------------------------------
-- B2. Deactivation cancels future bookings / refused with a visit under way
-- ---------------------------------------------------------------------

insert into t_ids values ('bConf', pg_temp.book(pg_temp.id('c3'), pg_temp.id('p3'), 'essential-bath', 22, '09:00'));
select pg_temp.assign(pg_temp.id('bConf'), pg_temp.id('staff2'));
insert into t_ids values ('bDone', pg_temp.book(pg_temp.id('c3'), pg_temp.id('p3'), 'essential-bath', 23, '09:00'));
select pg_temp.assign(pg_temp.id('bDone'), pg_temp.id('staff2'));
select pg_temp.travel(pg_temp.id('bDone'), date_trunc('hour', now()) - interval '3 days', 'completed');

select pg_temp.login(pg_temp.id('admin'));
select * from public.admin_update_user_access(pg_temp.id('c3'), 'customer', false);
select pg_temp.logout();

select pg_temp.ok((select bool_and(status = 'cancelled' and cancellation_reason = 'Account deactivated' and cancelled_by = pg_temp.id('admin'))
                   from public.bookings where id in (pg_temp.id('bS'), pg_temp.id('bConf'))), 'B2.1 future pending + confirmed cancelled');
select pg_temp.ok((select status from public.bookings where id = pg_temp.id('bDone')) = 'completed', 'B2.2 past completed visit untouched');
select pg_temp.ok((select count(*) from public.booking_status_history
                   where booking_id in (pg_temp.id('bS'), pg_temp.id('bConf')) and to_status = 'cancelled' and changed_by = pg_temp.id('admin')) = 2,
  'B2.3 cancellations logged in the status history');
select pg_temp.login(pg_temp.id('c3'));
select pg_temp.err(format('select public.create_booking(%L, %L, %L, %L, %L, %L)',
    pg_temp.id('p3'), 'essential-bath', pg_temp.va_date(40), '09:00', '1 Test St', '23219'),
  'row-level security|must be active', 'B2.4 deactivated account cannot book');
select pg_temp.logout();

insert into t_ids values ('bD', pg_temp.book(pg_temp.id('c2'), pg_temp.id('p2'), 'essential-bath', 24, '09:00'));
select pg_temp.assign(pg_temp.id('bD'), pg_temp.id('staff1'));
select pg_temp.travel(pg_temp.id('bD'), now() - interval '30 minutes', 'in_progress');
select pg_temp.login(pg_temp.id('admin'));
select pg_temp.err(format('select * from public.admin_update_user_access(%L, %L, false)', pg_temp.id('c2'), 'customer'),
  'service in progress', 'B2.5 refused while a visit is under way');
select pg_temp.logout();
select pg_temp.ok((select is_active from public.profiles where id = pg_temp.id('c2')), 'B2.6 account still active');

-- ---------------------------------------------------------------------
-- F. Full work flow up to completed (set_booking_status timing rules)
-- ---------------------------------------------------------------------

insert into t_ids values ('bF', pg_temp.book(pg_temp.id('c2'), pg_temp.id('p2'), 'essential-bath', 15, '09:00'));
select pg_temp.assign(pg_temp.id('bF'), pg_temp.id('staff1'));

select pg_temp.login(pg_temp.id('staff1'));
select pg_temp.err(format('select public.set_booking_status(%L, %L)', pg_temp.id('bF'), 'on_the_way'), 'Too early', 'F1 Start Trip refused > 3 h before');
select pg_temp.logout();

select pg_temp.travel(pg_temp.id('bF'), now() + interval '1 hour', 'confirmed');
select pg_temp.login(pg_temp.id('staff1'));
select public.set_booking_status(pg_temp.id('bF'), 'on_the_way');
select public.set_booking_status(pg_temp.id('bF'), 'in_progress');
select pg_temp.err(format('select public.set_booking_status(%L, %L)', pg_temp.id('bF'), 'completed'), 'before it starts', 'F2 Complete refused before the start');
select pg_temp.logout();

select pg_temp.travel(pg_temp.id('bF'), now() - interval '2 hours', 'in_progress');
select pg_temp.login(pg_temp.id('staff1'));
select public.set_booking_status(pg_temp.id('bF'), 'completed');
select pg_temp.err(format('select public.set_booking_status(%L, %L)', pg_temp.id('bF'), 'in_progress'), 'Invalid status change', 'F3 completed is final');
select pg_temp.logout();

select pg_temp.ok((select array_agg(to_status::text order by id) from public.booking_status_history where booking_id = pg_temp.id('bF'))
  = array['pending', 'confirmed', 'on_the_way', 'in_progress', 'completed'], 'F4 full history pending -> completed');

-- ---------------------------------------------------------------------
-- C. B5: removing a groomer never leaves upcoming slots over capacity,
--    and the capacity lock is taken by both sides of the race
-- ---------------------------------------------------------------------

-- Advisory lock key as pg_locks shows it (low 32 bits of the bigint key).
-- PGlite (single-user) reports pid NULL and pg_backend_pid() 0.
create temp table t_capacity_key as select (hashtext('tika-capacity')::bigint & 4294967295) as objid;

insert into t_ids values ('bX1', pg_temp.book(pg_temp.id('c1'), pg_temp.id('p1'), 'essential-bath', 30, '09:00'));
insert into t_ids values ('bX2', pg_temp.book(pg_temp.id('c2'), pg_temp.id('p2'), 'essential-bath', 30, '09:00'));

select pg_temp.ok(exists (select 1 from pg_locks l, t_capacity_key k
  where l.locktype = 'advisory' and l.pid is not distinct from nullif(pg_backend_pid(), 0) and l.objid::bigint = k.objid and l.mode = 'ShareLock'),
  'C1 bookings take the capacity lock in SHARED mode');
select pg_temp.ok(not exists (select 1 from pg_locks l, t_capacity_key k
  where l.locktype = 'advisory' and l.pid is not distinct from nullif(pg_backend_pid(), 0) and l.objid::bigint = k.objid and l.mode = 'ExclusiveLock'),
  'C2 no exclusive capacity lock yet');

select pg_temp.login(pg_temp.id('admin'));
select pg_temp.err(format('select * from public.admin_update_user_access(%L, %L, false)', pg_temp.id('staff2'), 'staff'),
  'more bookings than available groomers', 'C3 deactivating a groomer that is needed is refused');
select pg_temp.err(format('select * from public.admin_update_user_access(%L, %L, true)', pg_temp.id('staff2'), 'customer'),
  'more bookings than available groomers', 'C4 ... and so is removing the staff role');
select pg_temp.logout();
select pg_temp.ok((select is_active and role = 'staff' from public.profiles where id = pg_temp.id('staff2')), 'C5 groomer unchanged after refusal');

select pg_temp.login(pg_temp.id('c2'));
select public.cancel_booking(pg_temp.id('bX2'), 'test');
select pg_temp.logout();

select pg_temp.login(pg_temp.id('admin'));
select * from public.admin_update_user_access(pg_temp.id('staff2'), 'staff', false);
select pg_temp.logout();
select pg_temp.ok(not (select is_active from public.profiles where id = pg_temp.id('staff2')), 'C6 allowed once the slot fits the remaining groomers');
select pg_temp.ok(exists (select 1 from pg_locks l, t_capacity_key k
  where l.locktype = 'advisory' and l.pid is not distinct from nullif(pg_backend_pid(), 0) and l.objid::bigint = k.objid and l.mode = 'ExclusiveLock'),
  'C7 removing a groomer takes the capacity lock in EXCLUSIVE mode');

-- Finish staff1's visit under way (B2.5), so only capacity can block C8.
select pg_temp.travel(pg_temp.id('bD'), date_trunc('hour', now()) - interval '5 hours', 'completed');
select pg_temp.login(pg_temp.id('admin'));
select pg_temp.err(format('select * from public.admin_update_user_access(%L, %L, false)', pg_temp.id('staff1'), 'staff'),
  'more bookings than available groomers', 'C8 the last groomer cannot be removed while bookings are upcoming');
select pg_temp.logout();

-- ---------------------------------------------------------------------
-- P. Protected columns (regression)
-- ---------------------------------------------------------------------

select pg_temp.login(pg_temp.id('c1'));
select pg_temp.err(format('update public.bookings set duration_minutes = 15 where id = %L', pg_temp.id('b1')), 'permission denied', 'P1 duration not writable');
select pg_temp.err(format('update public.bookings set price = 1 where id = %L', pg_temp.id('b1')), 'permission denied', 'P2 price not writable');
select pg_temp.logout();

-- ---------------------------------------------------------------------
-- Result: always an error, so every change above is rolled back.
-- ---------------------------------------------------------------------

do $$
begin
  raise exception 'TIKA_TESTS_PASSED (% checks). This error is expected: it rolls back every test change.',
    (select count(*) from t_checks);
end;
$$;
