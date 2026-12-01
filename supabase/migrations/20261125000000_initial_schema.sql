-- =====================================================================
-- TIKA — Mobile Dog Grooming
-- Migration: initial schema, roles, RLS policies and explicit GRANTs
--
-- STATUS: architecture approved, revision 2 — NOT applied to the remote
-- project yet. Design notes: docs/supabase-architecture.md
-- Rollback: supabase/scripts/rollback_initial_schema.sql
--
-- Security model
--   * The publishable key is public. Every access decision is enforced
--     here: table/column GRANTs + Row Level Security + triggers.
--   * The project does not auto-grant API access to new objects, so every
--     privilege below is explicit. Anything not granted is denied.
--   * Deactivated accounts lose access to every private row even while
--     their JWT is still valid: policies use private.active_uid(), which
--     returns NULL for them.
--   * Roles (customer / staff / admin) live in public.profiles.role and can
--     only be changed by an admin through public.admin_update_user_access().
--   * Prices, booking codes, status and staff assignment are never accepted
--     from the client: column GRANTs exclude them and triggers enforce them.
--   * Internal staff notes and price-adjustment audit live in separate
--     tables that customers cannot read.
--   * Bookings are never deleted through the API (no DELETE grant).
--     Cancellation is a status change done through public.cancel_booking().
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 0. Extensions and private schema
-- ---------------------------------------------------------------------

-- Needed to combine "=" on uuid with "&&" on ranges in EXCLUDE constraints.
-- Available on Supabase; installed in the "extensions" schema by convention.
create extension if not exists btree_gist with schema extensions;

-- Helper functions used by policies and triggers. This schema is NOT
-- exposed through the Data API, so its functions cannot be called via RPC.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;

-- ---------------------------------------------------------------------
-- 1. Types
-- ---------------------------------------------------------------------

create type public.app_role as enum ('customer', 'staff', 'admin');

-- Values match src/components/ui/SizeChipGroup.jsx
create type public.pet_size as enum ('small', 'medium', 'large', 'giant');

-- Values match TEMPERAMENT_OPTIONS in src/pages/booking/PetCustomerInfo.jsx
-- (the form's empty option '' must be sent as NULL).
create type public.pet_temperament as enum ('calm', 'nervous', 'active', 'reactive');

-- 'confirmed' / 'on_the_way' / 'in_progress' / 'completed' match STATUS_META
-- in src/pages/staff/StaffDashboard.jsx; 'pending' and 'cancelled' are new.
create type public.booking_status as enum (
  'pending', 'confirmed', 'on_the_way', 'in_progress', 'completed', 'cancelled'
);

-- What every booking RPC returns: no addresses, notes or other users' ids.
create type public.booking_summary as (
  id               uuid,
  booking_code     text,
  status           public.booking_status,
  price            numeric(10, 2),
  scheduled_start  timestamptz,
  scheduled_end    timestamptz
);

-- ---------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------

-- 2.1 profiles — one row per auth.users row, created by trigger.
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text not null default '' check (char_length(full_name) <= 100),
  -- Copied from auth.users (already validated by Supabase Auth). No format
  -- CHECK here so an unusual but valid address can never block a sign-up.
  email       text check (email is null or char_length(email) <= 320),
  -- Same rule as isValidUSPhone() + PHONE_MAX_LENGTH in src/utils/validation.js
  phone       text check (
                phone is null or (
                  char_length(phone) <= 20
                  and phone ~ '^[0-9\s()+.-]+$'
                  and regexp_replace(phone, '\D', '', 'g') ~ '^1?[0-9]{10}$'
                )
              ),
  role        public.app_role not null default 'customer',
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index profiles_active_staff_idx on public.profiles (role) where is_active;

-- 2.2 services — catalog. Single source of truth for prices.
create table public.services (
  id                uuid primary key default gen_random_uuid(),
  -- Same values as the `id` field of src/data/services.js
  slug              text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name              text not null check (char_length(btrim(name)) between 1 and 80),
  tagline           text not null default '' check (char_length(tagline) <= 200),
  price             numeric(10, 2) not null check (price > 0 and price <= 10000),
  duration_minutes  integer not null check (duration_minutes between 15 and 480),
  duration_label    text not null default '' check (char_length(duration_label) <= 40),
  duration_short    text not null default '' check (char_length(duration_short) <= 20),
  badge             text check (badge is null or char_length(badge) <= 40),
  features          text[] not null default '{}' check (cardinality(features) <= 12),
  is_active         boolean not null default true,
  sort_order        smallint not null default 0,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

-- 2.3 pets — owned by a customer profile.
create table public.pets (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  name         text not null check (char_length(name) between 1 and 60),
  breed        text check (breed is null or char_length(breed) between 1 and 80),
  -- The form uses <input type="number">, which accepts decimals (puppies).
  age_years    numeric(3, 1) check (age_years is null or age_years between 0 and 30),
  size         public.pet_size not null,
  temperament  public.pet_temperament,
  notes        text check (notes is null or char_length(notes) between 1 and 1000), -- allergies / health (sensitive)
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index pets_owner_id_idx on public.pets (owner_id);

-- 2.4 bookings — main entity.
create table public.bookings (
  id                   uuid primary key default gen_random_uuid(),
  -- Human-readable reference shown on the confirmation page. Generated by
  -- the server; display only, never used as proof of ownership.
  booking_code         text not null unique
                       default ('TK-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))),
  customer_id          uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  pet_id               uuid not null references public.pets (id) on delete restrict,
  service_id           uuid not null references public.services (id) on delete restrict,
  assigned_staff_id    uuid references public.profiles (id) on delete restrict,
  status               public.booking_status not null default 'pending',
  -- Copied from services.price by trigger; only changed afterwards through
  -- admin_adjust_booking_price() (audited).
  price                numeric(10, 2) not null check (price >= 0 and price <= 10000),
  scheduled_start      timestamptz not null,
  scheduled_end        timestamptz not null, -- filled by trigger from service duration
  -- The form has a single "Full Street Address" field (city included).
  address_line         text not null check (char_length(address_line) between 1 and 200),
  address_apt          text check (address_apt is null or char_length(address_apt) between 1 and 40),
  city                 text check (city is null or char_length(city) between 1 and 80),
  state                text not null default 'VA' check (state = 'VA'),
  zip                  text not null check (zip ~ '^[0-9]{5}(-[0-9]{4})?$'),
  customer_notes       text check (customer_notes is null or char_length(customer_notes) between 1 and 1000),
  cancelled_at         timestamptz,
  cancelled_by         uuid references public.profiles (id) on delete set null,
  cancellation_reason  text check (cancellation_reason is null or char_length(cancellation_reason) <= 500),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),

  constraint bookings_time_order check (scheduled_end > scheduled_start),
  constraint bookings_cancel_consistency check ((status = 'cancelled') = (cancelled_at is not null)),
  -- pending = waiting for a groomer; confirmed and later = groomer assigned.
  constraint bookings_assignment_consistency check (
       (status = 'pending' and assigned_staff_id is null)
    or (status in ('confirmed', 'on_the_way', 'in_progress', 'completed') and assigned_staff_id is not null)
    or status = 'cancelled'
  ),
  -- The same pet cannot have two active bookings that overlap in time
  -- (also blocks double submissions of the same booking).
  constraint bookings_no_pet_overlap exclude using gist (
    pet_id with =,
    tstzrange(scheduled_start, scheduled_end, '[)') with &&
  ) where (status <> 'cancelled'),
  -- A groomer cannot be assigned two overlapping active bookings.
  constraint bookings_no_staff_overlap exclude using gist (
    assigned_staff_id with =,
    tstzrange(scheduled_start, scheduled_end, '[)') with &&
  ) where (assigned_staff_id is not null and status <> 'cancelled')
);

create index bookings_customer_id_idx on public.bookings (customer_id, scheduled_start desc);
create index bookings_staff_schedule_idx on public.bookings (assigned_staff_id, scheduled_start)
  where assigned_staff_id is not null;
create index bookings_pet_id_idx on public.bookings (pet_id);
create index bookings_service_id_idx on public.bookings (service_id);
create index bookings_active_schedule_idx on public.bookings (scheduled_start) where status <> 'cancelled';

-- 2.5 booking_staff_notes — internal notes. Never visible to customers.
create table public.booking_staff_notes (
  booking_id  uuid primary key references public.bookings (id) on delete cascade,
  notes       text not null check (char_length(notes) between 1 and 1000),
  updated_by  uuid references public.profiles (id) on delete set null,
  updated_at  timestamptz not null default now()
);

-- 2.6 booking_status_history — append-only audit trail, written by trigger.
create table public.booking_status_history (
  id           bigint generated always as identity primary key,
  booking_id   uuid not null references public.bookings (id) on delete cascade,
  from_status  public.booking_status,
  to_status    public.booking_status not null,
  changed_by   uuid references public.profiles (id) on delete set null,
  changed_at   timestamptz not null default now()
);

create index booking_status_history_booking_idx on public.booking_status_history (booking_id, changed_at);

-- 2.7 booking_price_adjustments — append-only audit of manual price
-- changes (admin only), written by admin_adjust_booking_price().
create table public.booking_price_adjustments (
  id           bigint generated always as identity primary key,
  booking_id   uuid not null references public.bookings (id) on delete cascade,
  old_price    numeric(10, 2) not null,
  new_price    numeric(10, 2) not null check (new_price >= 0 and new_price <= 10000),
  reason       text not null check (char_length(reason) between 5 and 500),
  adjusted_by  uuid references public.profiles (id) on delete set null,
  adjusted_at  timestamptz not null default now(),
  constraint booking_price_adjustments_changed check (new_price <> old_price)
);

create index booking_price_adjustments_booking_idx on public.booking_price_adjustments (booking_id, adjusted_at);

-- ---------------------------------------------------------------------
-- 3. Business constants (private)
-- ---------------------------------------------------------------------

create function private.business_timezone() returns text
language sql immutable set search_path = ''
as $$ select 'America/New_York' $$;

-- Same 90-day window as getBookingDateBounds() in src/utils/validation.js,
-- counted in calendar days in Virginia.
create function private.booking_window_days() returns integer
language sql immutable set search_path = ''
as $$ select 90 $$;

-- Customers cannot cancel or reschedule closer than this to the start.
create function private.customer_change_cutoff() returns interval
language sql immutable set search_path = ''
as $$ select interval '24 hours' $$;

-- How early before the start a groomer may mark "on the way"/"in progress".
create function private.work_start_margin() returns interval
language sql immutable set search_path = ''
as $$ select interval '3 hours' $$;

-- ---------------------------------------------------------------------
-- 4. Authorization helpers (private, SECURITY DEFINER)
--    They bypass RLS to avoid recursive policies and only return booleans,
--    the caller's own id or the caller's own role.
-- ---------------------------------------------------------------------

-- auth.uid() only if the profile exists and is active, otherwise NULL.
create function private.active_uid() returns uuid
language sql stable security definer set search_path = ''
as $$
  select p.id
  from public.profiles p
  where p.id = (select auth.uid()) and p.is_active
$$;

-- Role of the current user, or NULL if not signed in / deactivated.
create function private.get_my_role() returns public.app_role
language sql stable security definer set search_path = ''
as $$
  select p.role
  from public.profiles p
  where p.id = (select auth.uid()) and p.is_active
$$;

create function private.is_admin() returns boolean
language sql stable security definer set search_path = ''
as $$ select coalesce(private.get_my_role() = 'admin', false) $$;

create function private.is_staff() returns boolean
language sql stable security definer set search_path = ''
as $$ select coalesce(private.get_my_role() = 'staff', false) $$;

-- Active staff assigned to this booking.
create function private.is_assigned_staff(p_booking_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.is_staff() and exists (
    select 1 from public.bookings b
    where b.id = p_booking_id
      and b.assigned_staff_id = (select auth.uid())
  )
$$;

-- Staff may read a customer's profile only while assigned to one of
-- that customer's non-cancelled bookings.
create function private.staff_can_view_customer(p_customer_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.is_staff() and exists (
    select 1 from public.bookings b
    where b.customer_id = p_customer_id
      and b.assigned_staff_id = (select auth.uid())
      and b.status <> 'cancelled'
  )
$$;

-- Same rule for pets (needed for allergies / temperament on the dashboard).
create function private.staff_can_view_pet(p_pet_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.is_staff() and exists (
    select 1 from public.bookings b
    where b.pet_id = p_pet_id
      and b.assigned_staff_id = (select auth.uid())
      and b.status <> 'cancelled'
  )
$$;

create function private.can_view_booking(p_booking_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.is_admin()
      or private.is_assigned_staff(p_booking_id)
      or exists (
        select 1 from public.bookings b
        where b.id = p_booking_id and b.customer_id = private.active_uid()
      )
$$;

-- Number of bookings that may run at the same time = number of active
-- groomers (one mobile unit each), never less than 1.
create function private.booking_capacity() returns integer
language sql stable security definer set search_path = ''
as $$
  select greatest(1, count(*))::integer
  from public.profiles
  where role = 'staff' and is_active
$$;

-- Conservative capacity check: counts every active booking overlapping
-- the requested range.
create function private.slot_has_capacity(
  p_start timestamptz, p_end timestamptz, p_exclude_booking_id uuid
) returns boolean
language sql stable security definer set search_path = ''
as $$
  select count(*) < private.booking_capacity()
  from public.bookings b
  where b.status <> 'cancelled'
    and b.id is distinct from p_exclude_booking_id
    and tstzrange(b.scheduled_start, b.scheduled_end, '[)') && tstzrange(p_start, p_end, '[)')
$$;

-- Business hours in Virginia: start on :00 or :30, between 08:00 and 19:00,
-- same calendar day.
create function private.is_within_business_hours(p_start timestamptz, p_end timestamptz) returns boolean
language sql stable set search_path = ''
as $$
  select
    extract(minute from (p_start at time zone private.business_timezone())) in (0, 30)
    and extract(second from (p_start at time zone private.business_timezone())) = 0
    and (p_start at time zone private.business_timezone())::time >= time '08:00'
    and (p_end at time zone private.business_timezone())::time <= time '19:00'
    and (p_start at time zone private.business_timezone())::date
        = (p_end at time zone private.business_timezone())::date
$$;

-- Future, and no later than today + 90 calendar days (Virginia dates).
create function private.is_within_booking_window(p_start timestamptz) returns boolean
language sql stable set search_path = ''
as $$
  select p_start > now()
     and (p_start at time zone private.business_timezone())::date
         <= (now() at time zone private.business_timezone())::date + private.booking_window_days()
$$;

-- Work-state transitions (staff / admin). Confirmation happens through
-- assign_booking(); cancellation through cancel_booking().
create function private.is_valid_status_transition(
  p_from public.booking_status, p_to public.booking_status
) returns boolean
language sql stable set search_path = ''
as $$
  select (p_from::text || '>' || p_to::text) = any (array[
    'confirmed>on_the_way',
    'confirmed>in_progress',
    'on_the_way>in_progress',
    'in_progress>completed'
  ])
$$;

-- ---------------------------------------------------------------------
-- 5. Trigger functions
-- ---------------------------------------------------------------------

create function private.set_updated_at() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Creates the profile on sign-up. The role is ALWAYS 'customer': user
-- metadata sent from the browser is never trusted for authorization.
create function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    new.email,
    left(btrim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), 100)
  );
  return new;
end;
$$;

create function private.handle_user_email_change() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.profiles set email = new.email where id = new.id;
  return new;
end;
$$;

-- SECURITY INVOKER on purpose: current_user is 'authenticated' for API
-- requests and the function owner inside SECURITY DEFINER RPCs/triggers.
create function private.profiles_before_write() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.full_name := btrim(coalesce(new.full_name, ''));
  new.phone := nullif(btrim(new.phone), '');

  if tg_op = 'UPDATE' and current_user in ('anon', 'authenticated') and (
       new.id         is distinct from old.id
    or new.role       is distinct from old.role
    or new.is_active  is distinct from old.is_active
    or new.email      is distinct from old.email
    or new.created_at is distinct from old.created_at
  ) then
    raise exception 'Not allowed to modify protected profile fields' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- Normalizes the optional form fields: the React form sends '' for them.
create function private.pets_before_write() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.name  := btrim(new.name);
  new.breed := nullif(btrim(new.breed), '');
  new.notes := nullif(btrim(new.notes), '');
  return new;
end;
$$;

-- Central validation for bookings. SECURITY INVOKER (see profiles_before_write).
create function private.bookings_before_write() returns trigger
language plpgsql set search_path = ''
as $$
declare
  v_is_api_user       boolean := current_user in ('anon', 'authenticated');
  v_is_admin          boolean := private.is_admin();
  v_service           record;
  v_schedule_changed  boolean;
begin
  -- 0. Normalize form input ------------------------------------------
  new.address_line   := btrim(new.address_line);
  new.address_apt    := nullif(btrim(new.address_apt), '');
  new.city           := nullif(btrim(new.city), '');
  new.zip            := btrim(new.zip);
  new.customer_notes := nullif(btrim(new.customer_notes), '');

  -- 1. Server-controlled fields --------------------------------------
  if tg_op = 'INSERT' then
    if v_is_api_user then
      new.status              := 'pending';
      new.assigned_staff_id   := null;
      new.cancelled_at        := null;
      new.cancelled_by        := null;
      new.cancellation_reason := null;
      if not v_is_admin then
        new.customer_id := (select auth.uid());
      end if;
    end if;
  elsif v_is_api_user then
    if new.id                  is distinct from old.id
    or new.booking_code        is distinct from old.booking_code
    or new.customer_id         is distinct from old.customer_id
    or new.pet_id              is distinct from old.pet_id
    or new.service_id          is distinct from old.service_id
    or new.price               is distinct from old.price
    or new.status              is distinct from old.status
    or new.assigned_staff_id   is distinct from old.assigned_staff_id
    or new.cancelled_at        is distinct from old.cancelled_at
    or new.cancelled_by        is distinct from old.cancelled_by
    or new.cancellation_reason is distinct from old.cancellation_reason
    or new.created_at          is distinct from old.created_at
    then
      raise exception 'Not allowed to modify protected booking fields' using errcode = '42501';
    end if;
    -- Direct edits (customer or admin) only while the visit has not started.
    if old.status not in ('pending', 'confirmed') then
      raise exception 'This booking can no longer be modified' using errcode = '22023';
    end if;
  end if;

  -- 2. Customer must be active with a complete contact profile ---------
  if tg_op = 'INSERT' then
    if not exists (
      select 1 from public.profiles p
      where p.id = new.customer_id
        and p.is_active
        and p.full_name <> ''
        and p.phone is not null
    ) then
      raise exception 'Customer profile must be active and include full name and phone'
        using errcode = '23514';
    end if;
  end if;

  -- 3. Pet must belong to the booking's customer ----------------------
  if tg_op = 'INSERT' or new.pet_id is distinct from old.pet_id
     or new.customer_id is distinct from old.customer_id then
    if not exists (
      select 1 from public.pets p where p.id = new.pet_id and p.owner_id = new.customer_id
    ) then
      raise exception 'Pet not found for this customer' using errcode = '23514';
    end if;
  end if;

  -- 4. Price and end time always come from the catalog ----------------
  v_schedule_changed := tg_op = 'INSERT'
    or new.scheduled_start is distinct from old.scheduled_start
    or new.service_id is distinct from old.service_id;

  if v_schedule_changed then
    select s.price, s.duration_minutes, s.is_active
      into v_service
      from public.services s
      where s.id = new.service_id;

    if not found or (not v_service.is_active
                     and (tg_op = 'INSERT' or new.service_id is distinct from old.service_id)) then
      raise exception 'Service not available' using errcode = '23514';
    end if;

    if tg_op = 'INSERT' or new.service_id is distinct from old.service_id then
      new.price := v_service.price;
    end if;

    new.scheduled_end := new.scheduled_start + make_interval(mins => v_service.duration_minutes);
  end if;

  -- 5. Schedule rules ------------------------------------------------
  if v_schedule_changed and new.status <> 'cancelled' then
    if not private.is_within_booking_window(new.scheduled_start) then
      raise exception 'The appointment must be in the future and within the next 90 days'
        using errcode = '23514';
    end if;
    if not private.is_within_business_hours(new.scheduled_start, new.scheduled_end) then
      raise exception 'The appointment is outside business hours' using errcode = '23514';
    end if;

    if tg_op = 'UPDATE' and v_is_api_user and not v_is_admin then
      if new.scheduled_start < now() + private.customer_change_cutoff() then
        raise exception 'Appointments can only be moved to a time more than 24 hours away'
          using errcode = '23514';
      end if;
      -- A customer reschedule goes back to the admin for re-assignment.
      new.status := 'pending';
      new.assigned_staff_id := null;
    end if;

    -- Serialize writes for the same Virginia day so two concurrent requests
    -- cannot both take the last free slot. The capacity query below runs
    -- as a new statement of this VOLATILE function, so under READ COMMITTED
    -- (the Data API default) it sees rows committed while we waited.
    perform pg_advisory_xact_lock(
      hashtext('tika-booking-day:' || (new.scheduled_start at time zone private.business_timezone())::date::text)
    );

    if not private.slot_has_capacity(
      new.scheduled_start, new.scheduled_end,
      case when tg_op = 'UPDATE' then old.id end
    ) then
      raise exception 'This time slot is no longer available' using errcode = '23P01';
    end if;
  end if;

  -- 6. Assigned staff must be an active groomer ------------------------
  if new.assigned_staff_id is not null
     and (tg_op = 'INSERT' or new.assigned_staff_id is distinct from old.assigned_staff_id) then
    if not exists (
      select 1 from public.profiles p
      where p.id = new.assigned_staff_id and p.role = 'staff' and p.is_active
    ) then
      raise exception 'Assigned user is not an active staff member' using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

create function private.log_booking_status() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into public.booking_status_history (booking_id, from_status, to_status, changed_by)
    values (
      new.id,
      case when tg_op = 'UPDATE' then old.status end,
      new.status,
      (select auth.uid())
    );
  end if;
  return null;
end;
$$;

-- ---------------------------------------------------------------------
-- 6. Triggers
-- ---------------------------------------------------------------------

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row when (new.email is distinct from old.email)
  execute function private.handle_user_email_change();

create trigger profiles_before_write
  before insert or update on public.profiles
  for each row execute function private.profiles_before_write();

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function private.set_updated_at();

create trigger services_set_updated_at
  before update on public.services
  for each row execute function private.set_updated_at();

create trigger pets_before_write
  before insert or update on public.pets
  for each row execute function private.pets_before_write();

create trigger pets_set_updated_at
  before update on public.pets
  for each row execute function private.set_updated_at();

create trigger bookings_before_write
  before insert or update on public.bookings
  for each row execute function private.bookings_before_write();

create trigger bookings_set_updated_at
  before update on public.bookings
  for each row execute function private.set_updated_at();

-- Not "update of status": that would miss status changes made by
-- bookings_before_write (e.g. a customer reschedule resets to 'pending').
create trigger bookings_log_status
  after insert or update on public.bookings
  for each row execute function private.log_booking_status();

-- ---------------------------------------------------------------------
-- 7. RPC functions (exposed through the Data API)
-- ---------------------------------------------------------------------

-- 7.1 Lets the frontend tell "deactivated account" apart from "no data".
-- Returns only the caller's own role and flag.
create function public.get_my_access()
returns table (role public.app_role, is_active boolean)
language sql stable security definer set search_path = ''
as $$
  select p.role, p.is_active
  from public.profiles p
  where p.id = (select auth.uid())
$$;

-- 7.2 Create a booking from the values the booking flow already collects:
-- service slug (booking.service.id), ISO date (schedule.isoDate) and slot
-- (schedule.time, e.g. '09:00 AM'). SECURITY INVOKER: runs with the
-- caller's GRANTs and RLS, and goes through bookings_before_write.
create function public.create_booking(
  p_pet_id          uuid,
  p_service_slug    text,
  p_date            date,
  p_time            time,
  p_address_line    text,
  p_zip             text,
  p_address_apt     text default null,
  p_city            text default null,
  p_customer_notes  text default null
) returns public.booking_summary
language plpgsql security invoker set search_path = ''
as $$
declare
  v_service_id  uuid;
  v_result      public.booking_summary;
begin
  select s.id into v_service_id
    from public.services s
    where s.slug = p_service_slug and s.is_active;
  if not found then
    raise exception 'Service not available' using errcode = 'P0002';
  end if;

  insert into public.bookings (
    pet_id, service_id, scheduled_start,
    address_line, address_apt, city, zip, customer_notes
  ) values (
    p_pet_id, v_service_id,
    (p_date + p_time) at time zone private.business_timezone(),
    p_address_line, p_address_apt, p_city, p_zip, p_customer_notes
  )
  returning id, booking_code, status, price, scheduled_start, scheduled_end
  into v_result;

  return v_result;
end;
$$;

-- 7.3 Reschedule (customer, > 24 h in advance; or admin). SECURITY INVOKER.
create function public.reschedule_booking(p_booking_id uuid, p_date date, p_time time)
returns public.booking_summary
language plpgsql security invoker set search_path = ''
as $$
declare
  v_result public.booking_summary;
begin
  update public.bookings
     set scheduled_start = (p_date + p_time) at time zone private.business_timezone()
   where id = p_booking_id
  returning id, booking_code, status, price, scheduled_start, scheduled_end
  into v_result;

  if not found then
    raise exception 'Booking not found or can no longer be modified' using errcode = 'P0002';
  end if;
  return v_result;
end;
$$;

-- 7.4 Logical cancellation.
--   customer: own booking, pending/confirmed, more than 24 h before start
--   admin:    pending/confirmed/on_the_way, any time
create function public.cancel_booking(p_booking_id uuid, p_reason text default null)
returns public.booking_summary
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid      uuid := private.active_uid();
  v_role     public.app_role := private.get_my_role();
  v_booking  public.bookings;
  v_result   public.booking_summary;
begin
  if v_uid is null or v_role is null then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  select * into v_booking from public.bookings where id = p_booking_id for update;

  -- Same message whether the booking does not exist or is someone else's.
  if not found or (v_booking.customer_id <> v_uid and v_role <> 'admin') then
    raise exception 'Booking not found' using errcode = 'P0002';
  end if;

  if v_role = 'admin' then
    if v_booking.status not in ('pending', 'confirmed', 'on_the_way') then
      raise exception 'This booking can no longer be cancelled' using errcode = '22023';
    end if;
  else
    if v_booking.status not in ('pending', 'confirmed') then
      raise exception 'This booking can no longer be cancelled' using errcode = '22023';
    end if;
    if v_booking.scheduled_start < now() + private.customer_change_cutoff() then
      raise exception 'Bookings can only be cancelled more than 24 hours in advance' using errcode = '22023';
    end if;
  end if;

  update public.bookings
     set status = 'cancelled',
         cancelled_at = now(),
         cancelled_by = v_uid,
         cancellation_reason = nullif(left(btrim(coalesce(p_reason, '')), 500), '')
   where id = p_booking_id
  returning id, booking_code, status, price, scheduled_start, scheduled_end
  into v_result;

  return v_result;
end;
$$;

-- 7.5 Work-state workflow (assigned staff or admin). Replaces the
-- in-memory "Complete Service" button of the current StaffDashboard.
create function public.set_booking_status(p_booking_id uuid, p_status public.booking_status)
returns public.booking_summary
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid      uuid := private.active_uid();
  v_role     public.app_role := private.get_my_role();
  v_booking  public.bookings;
  v_result   public.booking_summary;
begin
  if v_uid is null or v_role is null or v_role not in ('staff', 'admin') then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  select * into v_booking from public.bookings where id = p_booking_id for update;

  if not found or (v_role = 'staff' and v_booking.assigned_staff_id is distinct from v_uid) then
    raise exception 'Booking not found' using errcode = 'P0002';
  end if;

  if not private.is_valid_status_transition(v_booking.status, p_status) then
    raise exception 'Invalid status change: % -> %', v_booking.status, p_status using errcode = '22023';
  end if;

  if p_status in ('on_the_way', 'in_progress')
     and now() < v_booking.scheduled_start - private.work_start_margin() then
    raise exception 'Too early to start this appointment' using errcode = '22023';
  end if;

  if p_status = 'completed' and now() < v_booking.scheduled_start then
    raise exception 'An appointment cannot be completed before it starts' using errcode = '22023';
  end if;

  update public.bookings set status = p_status where id = p_booking_id
  returning id, booking_code, status, price, scheduled_start, scheduled_end
  into v_result;

  return v_result;
end;
$$;

-- 7.6 Internal notes written by the assigned groomer (or admin).
-- Empty text deletes the note. Returns NULL in that case.
create function public.update_staff_notes(p_booking_id uuid, p_notes text)
returns public.booking_staff_notes
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid      uuid := private.active_uid();
  v_role     public.app_role := private.get_my_role();
  v_booking  public.bookings;
  v_notes    text := nullif(left(btrim(coalesce(p_notes, '')), 1000), '');
  v_row      public.booking_staff_notes;
begin
  if v_uid is null or v_role is null or v_role not in ('staff', 'admin') then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  select * into v_booking from public.bookings where id = p_booking_id for update;

  if not found or (v_role = 'staff' and v_booking.assigned_staff_id is distinct from v_uid) then
    raise exception 'Booking not found' using errcode = 'P0002';
  end if;

  if v_notes is null then
    delete from public.booking_staff_notes where booking_id = p_booking_id;
    return null;
  end if;

  insert into public.booking_staff_notes (booking_id, notes, updated_by, updated_at)
  values (p_booking_id, v_notes, v_uid, now())
  on conflict (booking_id) do update
    set notes = excluded.notes, updated_by = excluded.updated_by, updated_at = excluded.updated_at
  returning * into v_row;

  return v_row;
end;
$$;

-- 7.7 Assign / unassign a groomer (admin). Assigning confirms a pending
-- booking; unassigning sends it back to pending.
create function public.assign_booking(p_booking_id uuid, p_staff_id uuid)
returns public.booking_summary
language plpgsql security definer set search_path = ''
as $$
declare
  v_booking  public.bookings;
  v_result   public.booking_summary;
begin
  if not private.is_admin() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'Booking not found' using errcode = 'P0002';
  end if;

  if v_booking.status not in ('pending', 'confirmed') then
    raise exception 'Only pending or confirmed bookings can be (re)assigned' using errcode = '22023';
  end if;

  if p_staff_id is not null and v_booking.scheduled_start <= now() then
    raise exception 'Cannot assign a booking whose start time has passed' using errcode = '22023';
  end if;

  -- bookings_before_write validates the staff member and
  -- bookings_no_staff_overlap rejects schedule conflicts (SQLSTATE 23P01).
  update public.bookings
     set assigned_staff_id = p_staff_id,
         status = case when p_staff_id is null then 'pending'::public.booking_status
                       else 'confirmed'::public.booking_status end
   where id = p_booking_id
  returning id, booking_code, status, price, scheduled_start, scheduled_end
  into v_result;

  return v_result;
end;
$$;

-- 7.8 Manual price adjustment (admin), e.g. size or coat surcharge.
-- Reason is mandatory and every change is written to
-- booking_price_adjustments in the same transaction.
create function public.admin_adjust_booking_price(
  p_booking_id uuid, p_new_price numeric, p_reason text
) returns public.booking_summary
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid      uuid := private.active_uid();
  v_reason   text := btrim(coalesce(p_reason, ''));
  v_booking  public.bookings;
  v_result   public.booking_summary;
begin
  if not private.is_admin() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  if char_length(v_reason) < 5 or char_length(v_reason) > 500 then
    raise exception 'A reason between 5 and 500 characters is required' using errcode = '22023';
  end if;

  if p_new_price is null or p_new_price < 0 or p_new_price > 10000
     or p_new_price <> round(p_new_price, 2) then
    raise exception 'Price must be between 0 and 10000 with at most 2 decimals' using errcode = '22023';
  end if;

  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'Booking not found' using errcode = 'P0002';
  end if;

  if v_booking.status = 'cancelled' then
    raise exception 'Cannot adjust the price of a cancelled booking' using errcode = '22023';
  end if;

  if v_booking.price = p_new_price then
    raise exception 'The new price is the same as the current price' using errcode = '22023';
  end if;

  insert into public.booking_price_adjustments (booking_id, old_price, new_price, reason, adjusted_by)
  values (p_booking_id, v_booking.price, p_new_price, v_reason, v_uid);

  update public.bookings set price = p_new_price where id = p_booking_id
  returning id, booking_code, status, price, scheduled_start, scheduled_end
  into v_result;

  return v_result;
end;
$$;

-- 7.9 The only way to change a role or deactivate an account (admin).
-- Removing a groomer (role change or deactivation) is refused while they
-- have a visit in progress; their confirmed bookings go back to pending.
create function public.admin_update_user_access(
  p_user_id uuid, p_role public.app_role, p_is_active boolean
) returns table (id uuid, role public.app_role, is_active boolean)
language plpgsql security definer set search_path = ''
as $$
declare
  v_profile public.profiles;
begin
  if not private.is_admin() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  if p_user_id = (select auth.uid()) then
    raise exception 'Admins cannot change their own access' using errcode = '42501';
  end if;

  if p_role is null or p_is_active is null then
    raise exception 'Role and active flag are required' using errcode = '22023';
  end if;

  select * into v_profile from public.profiles p where p.id = p_user_id for update;
  if not found then
    raise exception 'User not found' using errcode = 'P0002';
  end if;

  if v_profile.role = 'staff' and (p_role <> 'staff' or not p_is_active) then
    if exists (
      select 1 from public.bookings b
      where b.assigned_staff_id = p_user_id and b.status in ('on_the_way', 'in_progress')
    ) then
      raise exception 'This staff member has an appointment in progress' using errcode = '22023';
    end if;

    update public.bookings b
       set assigned_staff_id = null, status = 'pending'
     where b.assigned_staff_id = p_user_id and b.status = 'confirmed';
  end if;

  update public.profiles p
     set role = p_role, is_active = p_is_active
   where p.id = p_user_id;

  return query select p_user_id, p_role, p_is_active;
end;
$$;

-- 7.10 Slot availability for the date/time step. Same inputs as the form
-- (service slug, ISO date, list of slot times). Returns only booleans,
-- never booking data, so it is safe for anonymous visitors.
create function public.get_slot_availability(p_service_slug text, p_date date, p_times time[])
returns table (slot_time time, available boolean)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_duration integer;
begin
  if coalesce(cardinality(p_times), 0) > 48 then
    raise exception 'Too many slots requested' using errcode = '22023';
  end if;

  select s.duration_minutes into v_duration
    from public.services s
    where s.slug = p_service_slug and s.is_active;
  if not found then
    raise exception 'Service not available' using errcode = 'P0002';
  end if;

  return query
    select
      t.tm,
      private.is_within_booking_window(st.ts)
        and private.is_within_business_hours(st.ts, st.ts + make_interval(mins => v_duration))
        and private.slot_has_capacity(st.ts, st.ts + make_interval(mins => v_duration), null)
    from unnest(p_times) as t (tm)
    cross join lateral (
      select (p_date + t.tm) at time zone private.business_timezone() as ts
    ) as st;
end;
$$;

-- ---------------------------------------------------------------------
-- 8. Row Level Security
--    Every "own row" check uses private.active_uid(), which is NULL for
--    deactivated accounts, so a still-valid JWT is not enough.
-- ---------------------------------------------------------------------

alter table public.profiles                  enable row level security;
alter table public.services                  enable row level security;
alter table public.pets                      enable row level security;
alter table public.bookings                  enable row level security;
alter table public.booking_staff_notes       enable row level security;
alter table public.booking_status_history    enable row level security;
alter table public.booking_price_adjustments enable row level security;

-- profiles ------------------------------------------------------------
create policy "profiles: read own, assigned customers (staff), all (admin)"
  on public.profiles for select to authenticated
  using (
    id = (select private.active_uid())
    or (select private.is_admin())
    or private.staff_can_view_customer(id)
  );

create policy "profiles: update own contact data"
  on public.profiles for update to authenticated
  using (id = (select private.active_uid()))
  with check (id = (select private.active_uid()));
-- No INSERT policy: profiles are created by on_auth_user_created.
-- No DELETE policy: accounts are deactivated, not deleted, from the app.

-- services ------------------------------------------------------------
create policy "services: public catalog"
  on public.services for select to anon
  using (is_active);

create policy "services: catalog (admin also sees inactive)"
  on public.services for select to authenticated
  using (is_active or (select private.is_admin()));

create policy "services: admin insert"
  on public.services for insert to authenticated
  with check ((select private.is_admin()));

create policy "services: admin update"
  on public.services for update to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));

create policy "services: admin delete (only if never booked, FK restrict)"
  on public.services for delete to authenticated
  using ((select private.is_admin()));

-- pets ----------------------------------------------------------------
create policy "pets: read own, assigned (staff), all (admin)"
  on public.pets for select to authenticated
  using (
    owner_id = (select private.active_uid())
    or (select private.is_admin())
    or private.staff_can_view_pet(id)
  );

create policy "pets: create own (admin for anyone)"
  on public.pets for insert to authenticated
  with check (owner_id = (select private.active_uid()) or (select private.is_admin()));

create policy "pets: update own (admin any)"
  on public.pets for update to authenticated
  using (owner_id = (select private.active_uid()) or (select private.is_admin()))
  with check (owner_id = (select private.active_uid()) or (select private.is_admin()));

create policy "pets: delete own if never booked (FK restrict)"
  on public.pets for delete to authenticated
  using (owner_id = (select private.active_uid()) or (select private.is_admin()));

-- bookings ------------------------------------------------------------
create policy "bookings: read own, assigned (staff), all (admin)"
  on public.bookings for select to authenticated
  using (
    customer_id = (select private.active_uid())
    or (assigned_staff_id = (select auth.uid()) and (select private.is_staff()))
    or (select private.is_admin())
  );

create policy "bookings: create own (admin for anyone)"
  on public.bookings for insert to authenticated
  with check (customer_id = (select private.active_uid()) or (select private.is_admin()));

create policy "bookings: owner edits while pending/confirmed and > 24 h away; admin"
  on public.bookings for update to authenticated
  using (
    (
      customer_id = (select private.active_uid())
      and status in ('pending', 'confirmed')
      and scheduled_start > now() + private.customer_change_cutoff()
    )
    or (select private.is_admin())
  )
  with check (customer_id = (select private.active_uid()) or (select private.is_admin()));
-- No DELETE policy and no DELETE grant: permanent deletion is only
-- possible from the Supabase dashboard / SQL under the retention policy.

-- booking_staff_notes -------------------------------------------------
create policy "staff notes: assigned staff and admin only"
  on public.booking_staff_notes for select to authenticated
  using ((select private.is_admin()) or private.is_assigned_staff(booking_id));
-- Written only through update_staff_notes().

-- booking_status_history ----------------------------------------------
create policy "booking history: same audience as the booking"
  on public.booking_status_history for select to authenticated
  using (private.can_view_booking(booking_id));
-- Written only by bookings_log_status.

-- booking_price_adjustments -------------------------------------------
create policy "price adjustments: admin only"
  on public.booking_price_adjustments for select to authenticated
  using ((select private.is_admin()));
-- Written only through admin_adjust_booking_price().

-- ---------------------------------------------------------------------
-- 9. Explicit privileges (restrictive)
-- ---------------------------------------------------------------------

-- Start from zero on every object, then grant only what is needed.
revoke all on table
  public.profiles, public.services, public.pets, public.bookings,
  public.booking_staff_notes, public.booking_status_history, public.booking_price_adjustments
  from public, anon, authenticated;

-- profiles: read (RLS filters rows); edit only contact columns.
grant select on public.profiles to authenticated;
grant update (full_name, phone) on public.profiles to authenticated;

-- services: public read; writes only for authenticated, RLS = admin.
grant select on public.services to anon, authenticated;
grant insert (slug, name, tagline, price, duration_minutes, duration_label, duration_short,
              badge, features, is_active, sort_order)
  on public.services to authenticated;
grant update (slug, name, tagline, price, duration_minutes, duration_label, duration_short,
              badge, features, is_active, sort_order)
  on public.services to authenticated;
grant delete on public.services to authenticated;

-- pets
grant select on public.pets to authenticated;
grant insert (owner_id, name, breed, age_years, size, temperament, notes) on public.pets to authenticated;
grant update (name, breed, age_years, size, temperament, notes) on public.pets to authenticated;
grant delete on public.pets to authenticated;

-- bookings: no price / status / code / staff columns, no DELETE.
grant select on public.bookings to authenticated;
grant insert (customer_id, pet_id, service_id, scheduled_start,
              address_line, address_apt, city, zip, customer_notes)
  on public.bookings to authenticated;
grant update (scheduled_start, address_line, address_apt, city, zip, customer_notes)
  on public.bookings to authenticated;

-- notes and audit tables: read only (RLS decides who).
grant select on public.booking_staff_notes       to authenticated;
grant select on public.booking_status_history    to authenticated;
grant select on public.booking_price_adjustments to authenticated;

-- Functions: PostgreSQL grants EXECUTE to PUBLIC by default — revoke it.
revoke all on all functions in schema private from public, anon, authenticated;

-- Helpers evaluated inside RLS policies / invoker triggers run as the
-- caller, so the caller needs EXECUTE on them.
grant execute on function
  private.business_timezone(),
  private.booking_window_days(),
  private.customer_change_cutoff(),
  private.work_start_margin(),
  private.active_uid(),
  private.get_my_role(),
  private.is_admin(),
  private.is_staff(),
  private.is_assigned_staff(uuid),
  private.staff_can_view_customer(uuid),
  private.staff_can_view_pet(uuid),
  private.can_view_booking(uuid),
  private.slot_has_capacity(timestamptz, timestamptz, uuid),
  private.is_within_business_hours(timestamptz, timestamptz),
  private.is_within_booking_window(timestamptz)
  to authenticated;

-- Supabase Auth inserts into auth.users as supabase_auth_admin. Trigger
-- functions are SECURITY DEFINER; these grants only make that path explicit.
grant usage on schema private to supabase_auth_admin;
grant execute on function private.handle_new_user(), private.handle_user_email_change()
  to supabase_auth_admin;

revoke all on function
  public.get_my_access(),
  public.create_booking(uuid, text, date, time, text, text, text, text, text),
  public.reschedule_booking(uuid, date, time),
  public.cancel_booking(uuid, text),
  public.set_booking_status(uuid, public.booking_status),
  public.update_staff_notes(uuid, text),
  public.assign_booking(uuid, uuid),
  public.admin_adjust_booking_price(uuid, numeric, text),
  public.admin_update_user_access(uuid, public.app_role, boolean),
  public.get_slot_availability(text, date, time[])
  from public, anon, authenticated;

grant execute on function
  public.get_my_access(),
  public.create_booking(uuid, text, date, time, text, text, text, text, text),
  public.reschedule_booking(uuid, date, time),
  public.cancel_booking(uuid, text),
  public.set_booking_status(uuid, public.booking_status),
  public.update_staff_notes(uuid, text),
  public.assign_booking(uuid, uuid),
  public.admin_adjust_booking_price(uuid, numeric, text),
  public.admin_update_user_access(uuid, public.app_role, boolean)
  to authenticated;

grant execute on function public.get_slot_availability(text, date, time[]) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 10. Seed: service catalog (same values as src/data/services.js)
-- ---------------------------------------------------------------------

insert into public.services
  (slug, name, tagline, price, duration_minutes, duration_label, duration_short, badge, features, sort_order)
values
  ('essential-bath', 'Essential Bath',
   'A refreshing cleanse to maintain hygiene and a healthy coat.',
   50.00, 60, 'Approx. 1 hour', '1h', null,
   array['Hypoallergenic shampoo bath', 'Blow dry and brushing', 'Ear and tear-stain cleaning', 'Nail trimming'],
   1),
  ('full-grooming', 'Full Grooming',
   'Complete styling and pampering for a flawless look.',
   85.00, 120, 'Approx. 1.5-2 hours', '1.5 - 2h', 'Most Popular',
   array['Everything in Essential Bath', 'Breed-specific or custom haircut', 'Deep deshedding (if applicable)', 'Sanitary trim and paw pad shaving'],
   2),
  ('vip-treatment', 'VIP Treatment',
   'The ultimate luxury spa experience with premium products.',
   130.00, 150, 'Approx. 2.5 hours', '2.5h', 'Luxury',
   array['Everything in Full Grooming', 'Blueberry facial scrub', 'Relaxing massage and paw balm', 'Basic cosmetic teeth cleaning'],
   3);

commit;
