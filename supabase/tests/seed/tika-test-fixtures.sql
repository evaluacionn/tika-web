-- =====================================================================
-- TIKA — Fictitious data for manual UI testing. ISOLATED TEST PROJECT ONLY.
--
-- Creates bookings in every state the Phase 3 screens need (see
-- supabase/tests/README.md, section 4). Safe to run again: it first removes
-- the data it created before.
--
-- SAFETY. The script aborts without changing anything unless ALL of this holds:
--   * every account (auth.users and public.profiles) uses @tika-test.invalid,
--     so a database with real users is never touched;
--   * the five expected test accounts exist with their expected roles;
--   * groomer 1 is active and both customers are active with a phone;
--   * migration 20261201120000 is applied.
--
-- If your five test accounts use other addresses, edit ONLY section 0.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 0. Expected test accounts (created as described in README section 2.4)
-- ---------------------------------------------------------------------
create temp table t_accounts (k text primary key, email text not null unique, expected_role public.app_role not null) on commit drop;
insert into t_accounts values
  ('admin',      'admin@tika-test.invalid',      'admin'),
  ('groomer1',   'groomer1@tika-test.invalid',   'staff'),
  ('groomer2',   'groomer2@tika-test.invalid',   'staff'),
  ('customer_a', 'customer-a@tika-test.invalid', 'customer'),
  ('customer_b', 'customer-b@tika-test.invalid', 'customer');
  
-- ---------------------------------------------------------------------
-- 1. Guards
-- ---------------------------------------------------------------------
do $$
declare
  v_problems text[] := '{}';
  v_count    integer;
  r          record;
begin
  select count(*) into v_count from auth.users u where u.email is null or u.email not ilike '%@tika-test.invalid';
  if v_count > 0 then
    v_problems := v_problems || format('%s account(s) in auth.users outside @tika-test.invalid', v_count);
  end if;

  select count(*) into v_count from public.profiles p where p.email is null or p.email not ilike '%@tika-test.invalid';
  if v_count > 0 then
    v_problems := v_problems || format('%s profile(s) outside @tika-test.invalid', v_count);
  end if;

  if exists (select 1 from t_accounts where email not ilike '%@tika-test.invalid') then
    v_problems := v_problems || 'section 0 lists an address outside @tika-test.invalid'::text;
  end if;

  for r in
    select a.k, a.email, a.expected_role, p.role, p.is_active, p.phone, p.id
    from t_accounts a left join public.profiles p on lower(p.email) = lower(a.email)
  loop
    if r.id is null then
      v_problems := v_problems || format('missing test account %s (%s)', r.k, r.email);
    elsif r.role <> r.expected_role then
      v_problems := v_problems || format('%s has role %s, expected %s', r.k, r.role, r.expected_role);
    elsif r.k in ('groomer1', 'customer_a', 'customer_b', 'admin') and not r.is_active then
      v_problems := v_problems || format('%s must be active', r.k);
    elsif r.k like 'customer%' and r.phone is null then
      v_problems := v_problems || format('%s needs a phone (README section 2.4)', r.k);
    end if;
  end loop;

  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'booking_price_adjustments' and column_name = 'customer_note') then
    v_problems := v_problems || 'migration 20261201120000 is not applied'::text;
  end if;

  -- Customer A ends with 3 active bookings; others made by hand would exceed the limit of 4.
  select count(*) into v_count
  from public.bookings b join public.profiles p on p.id = b.customer_id
  where lower(p.email) = (select lower(email) from t_accounts where k = 'customer_a')
    and b.address_line <> '1 Fixture Way, Richmond'
    and (b.status in ('on_the_way', 'in_progress') or (b.status in ('pending', 'confirmed') and b.scheduled_end > now()));
  if v_count > 0 then
    v_problems := v_problems || format('customer_a has %s active booking(s) made outside the fixtures; cancel them first', v_count);
  end if;

  if cardinality(v_problems) > 0 then
    raise exception 'TIKA fixtures aborted, nothing was changed: %', array_to_string(v_problems, '; ');
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 2. Helpers (temporary)
-- ---------------------------------------------------------------------
create temp table t_ids (k text primary key, id uuid not null) on commit drop;
grant select on t_ids, t_accounts to authenticated;

insert into t_ids select a.k, p.id from t_accounts a join public.profiles p on lower(p.email) = lower(a.email);

create or replace function pg_temp.id(p_key text) returns uuid language sql stable
as $$ select id from t_ids where k = p_key $$;

create or replace function pg_temp.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
end $$;

create or replace function pg_temp.logout() returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
end $$;

create or replace function pg_temp.va_date(p_days integer) returns date language sql stable
as $$ select (now() at time zone 'America/New_York')::date + p_days $$;

-- Every fixture booking uses this address, which is how re-runs find them.
create or replace function pg_temp.book(p_user uuid, p_pet uuid, p_slug text, p_days integer, p_time time)
returns uuid language plpgsql as $$
declare v uuid;
begin
  perform pg_temp.login(p_user);
  select (public.create_booking(p_pet, p_slug, pg_temp.va_date(p_days), p_time, '1 Fixture Way, Richmond', '23219')).id into v;
  perform pg_temp.logout();
  return v;
end $$;

create or replace function pg_temp.as_admin(p_sql text) returns void language plpgsql as $$
begin
  perform pg_temp.login(pg_temp.id('admin'));
  execute p_sql;
  perform pg_temp.logout();
end $$;

-- Moves a booking to a past date with a final status (booking triggers
-- disabled only for this statement; no API rule allows writing the past).
create or replace function pg_temp.travel(p_booking uuid, p_days integer, p_time time, p_status public.booking_status)
returns void language plpgsql as $$
declare v_start timestamptz := (pg_temp.va_date(p_days) + p_time) at time zone 'America/New_York';
begin
  alter table public.bookings disable trigger user;
  update public.bookings
     set scheduled_start = v_start,
         scheduled_end   = v_start + make_interval(mins => duration_minutes),
         status          = p_status
   where id = p_booking;
  alter table public.bookings enable trigger user;
  insert into public.booking_status_history (booking_id, from_status, to_status, changed_by, changed_at)
  values (p_booking, 'confirmed', 'on_the_way', pg_temp.id('groomer1'), v_start - interval '1 hour'),
         (p_booking, 'on_the_way', 'in_progress', pg_temp.id('groomer1'), v_start),
         (p_booking, 'in_progress', p_status, pg_temp.id('groomer1'), v_start + interval '90 minutes');
end $$;

-- ---------------------------------------------------------------------
-- 3. Remove the data of a previous run (only fixture rows of test accounts)
-- ---------------------------------------------------------------------
delete from public.bookings b
 where b.address_line = '1 Fixture Way, Richmond'
   and b.customer_id in (select id from t_ids);

delete from public.pets p
 where p.name like 'Fixture %'
   and p.owner_id in (select id from t_ids)
   and not exists (select 1 from public.bookings b where b.pet_id = p.id);

delete from public.services s
 where s.slug = 'fixture-retired-spa'
   and not exists (select 1 from public.bookings b where b.service_id = s.id);

-- ---------------------------------------------------------------------
-- 4. Pets
-- ---------------------------------------------------------------------
insert into public.pets (owner_id, name, breed, size, temperament, notes)
values (pg_temp.id('customer_a'), 'Fixture Bella', 'Poodle', 'small', 'calm', 'Sensitive skin: hypoallergenic shampoo only.'),
       (pg_temp.id('customer_a'), 'Fixture Rocky', 'Labrador', 'large', 'active', null);
insert into t_ids select 'bella', id from public.pets where owner_id = pg_temp.id('customer_a') and name = 'Fixture Bella';
insert into t_ids select 'rocky', id from public.pets where owner_id = pg_temp.id('customer_a') and name = 'Fixture Rocky';

-- Customer B ends with exactly 9 pets: adding one more reaches the limit of 10.
insert into public.pets (owner_id, name, size)
select pg_temp.id('customer_b'), 'Fixture Pet ' || n, 'medium'
from generate_series(1, greatest(0, 9 - (select count(*) from public.pets where owner_id = pg_temp.id('customer_b')))) n;
insert into t_ids select 'b_pet', id from public.pets where owner_id = pg_temp.id('customer_b') order by created_at limit 1;

-- A service that is no longer offered but still has a booking (B3).
insert into public.services (slug, name, tagline, price, duration_minutes, duration_label, is_active, sort_order)
values ('fixture-retired-spa', 'Retired Spa Package (fixture)', 'No longer offered', 95, 120, '2 hours', true, 999)
on conflict (slug) do update set is_active = true;

-- ---------------------------------------------------------------------
-- 5. Bookings (all start more than 24 h ahead, then some travel back)
-- ---------------------------------------------------------------------
-- The order matters: customer A may have at most 4 active bookings at a time,
-- so the history is created and moved to the past first.

-- Customer A: completed visits, 2 days ago (groomer still sees it) and 8 days ago (hidden).
insert into t_ids values ('a_done_2d',   pg_temp.book(pg_temp.id('customer_a'), pg_temp.id('rocky'), 'essential-bath', 10, '09:00'));
insert into t_ids values ('a_done_8d',   pg_temp.book(pg_temp.id('customer_a'), pg_temp.id('bella'), 'essential-bath', 11, '09:00'));
select pg_temp.as_admin(format('select public.assign_booking(%L, %L)', pg_temp.id(k), pg_temp.id('groomer1')))
from unnest(array['a_done_2d', 'a_done_8d']) k;
select pg_temp.travel(pg_temp.id('a_done_2d'), -2, '09:00', 'completed');
select pg_temp.travel(pg_temp.id('a_done_8d'), -8, '09:00', 'completed');

-- Customer A: a visit of groomer 1 cancelled by the admin (cancelled list).
insert into t_ids values ('a_cancelled', pg_temp.book(pg_temp.id('customer_a'), pg_temp.id('rocky'), 'essential-bath', 6, '09:00'));
select pg_temp.as_admin(format('select public.assign_booking(%L, %L)', pg_temp.id('a_cancelled'), pg_temp.id('groomer1')));
select pg_temp.as_admin(format('select public.cancel_booking(%L, %L)', pg_temp.id('a_cancelled'), 'Fixture: customer request'));

-- Customer A: three active bookings -> "3 of 4 active bookings".
insert into t_ids values ('a_confirmed', pg_temp.book(pg_temp.id('customer_a'), pg_temp.id('bella'), 'essential-bath', 3, '09:00'));
insert into t_ids values ('a_pending',   pg_temp.book(pg_temp.id('customer_a'), pg_temp.id('rocky'), 'essential-bath', 4, '10:30'));
insert into t_ids values ('a_retired',   pg_temp.book(pg_temp.id('customer_a'), pg_temp.id('bella'), 'fixture-retired-spa', 5, '13:00'));
update public.services set is_active = false where slug = 'fixture-retired-spa';

-- Customer B: one confirmed booking (deactivating B cancels it).
insert into t_ids values ('b_confirmed', pg_temp.book(pg_temp.id('customer_b'), pg_temp.id('b_pet'), 'essential-bath', 7, '10:30'));

select pg_temp.as_admin(format('select public.assign_booking(%L, %L)', pg_temp.id(k), pg_temp.id('groomer1')))
from unnest(array['a_confirmed', 'b_confirmed']) k;

-- Price changes: one with a message for the customer, one without.
select pg_temp.as_admin(format(
  'select public.admin_adjust_booking_price(%L, 80, %L, %L)', pg_temp.id('a_confirmed'),
  'Fixture internal reason: matted coat, 30 extra minutes',
  'Extra time was needed to gently remove mats from Bella''s coat.'));
select pg_temp.as_admin(format(
  'select public.admin_adjust_booking_price(%L, 60, %L)', pg_temp.id('a_pending'),
  'Fixture internal reason: loyalty discount'));

-- Internal note on the recent visit (groomer 1 can still edit it).
insert into public.booking_staff_notes (booking_id, notes, updated_by)
values (pg_temp.id('a_done_2d'), 'Fixture note: used oatmeal shampoo, very calm.', pg_temp.id('groomer1'));

-- ---------------------------------------------------------------------
-- 6. Summary
-- ---------------------------------------------------------------------
select t.k as fixture, b.booking_code, b.status, s.name as service, b.price,
       to_char(b.scheduled_start at time zone 'America/New_York', 'Dy DD Mon HH12:MI AM') as virginia_time
from t_ids t
join public.bookings b on b.id = t.id
join public.services s on s.id = b.service_id
order by b.scheduled_start;

commit;
