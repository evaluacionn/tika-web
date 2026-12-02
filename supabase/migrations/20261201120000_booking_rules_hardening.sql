-- =====================================================================
-- TIKA — Mobile Dog Grooming
-- Migration 2 (incremental): booking rules hardening
--
-- Depends on: 20261125000000_initial_schema.sql (not modified).
-- Rollback:   supabase/scripts/rollback_20261201120000_booking_rules_hardening.sql
-- Tests:      supabase/tests/README.md
-- Design:     docs/supabase-architecture.md, section 10
--
-- Approved business rules implemented here
--   B1  At most 4 active bookings and 10 pets per customer (also under
--       concurrent requests: per-customer advisory locks).
--   B2  Deactivating an account cancels its future pending/confirmed
--       bookings; it is refused while the customer has a visit under way.
--       Deactivation and booking creation are serialized on the profile row.
--   B3  Bookings of a deactivated service can still be rescheduled; their
--       customer (and assigned groomer) can still read that service.
--   B4  Customers need 24 h notice for new bookings (admins are exempt);
--       get_slot_availability() hides slots inside that window.
--   B5  No active groomers = no new bookings (capacity 0, not 1). Removing
--       a groomer is refused if it would leave upcoming slots over
--       capacity; a capacity advisory lock serializes it with bookings.
--   B7  The booked duration is stored on the booking (duration_minutes) and
--       kept when rescheduling, even if the catalog duration changes later.
--   B8  Staff see completed visits for 7 days after they end, and cancelled
--       ones only through list_my_cancelled_assignments() (no personal
--       data) until the planned end. The same window applies to profiles,
--       pets, internal notes and status history.
--   U2  Price adjustments get an optional customer-facing note, separate
--       from the internal reason; customers read it with
--       get_my_price_adjustments().
--
-- Compatibility with the deployed frontend: every existing RPC keeps its
-- name and arguments (admin_adjust_booking_price gains an optional 4th
-- argument with a default), so the current site keeps working before the
-- Phase 3 frontend is published.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 0. Preconditions: the remote objects this migration replaces must be
--    exactly those of 20261125000000_initial_schema.sql. Bodies are
--    compared after collapsing whitespace, so CRLF/LF differences from the
--    SQL Editor do not matter. Any difference aborts the whole migration.
-- ---------------------------------------------------------------------

do $$
declare
  v_expected constant jsonb := '{
    "private.bookings_before_write()": "8596316b625c03207eaf7146cd0e129f",
    "private.pets_before_write()": "08bccda6ab31e74a97ea26b8ed32ad93",
    "private.booking_capacity()": "3a9ecad4211540ce1feb79f0d1781ffe",
    "private.is_assigned_staff(uuid)": "a69215f044c904cc14ef99b794137c81",
    "private.staff_can_view_customer(uuid)": "00c261233bfc67b9ff3025e302f43a87",
    "private.staff_can_view_pet(uuid)": "b8dd40875d58ba3d7fd920cd09201e6b",
    "public.admin_update_user_access(uuid, public.app_role, boolean)": "5d49911c9265f86d49d20638a2078573",
    "public.admin_adjust_booking_price(uuid, numeric, text)": "95297d00f46ae3b73bdbabf4c729a133",
    "public.get_slot_availability(text, date, time[])": "7176a076002897ea782afcf71dce2797",
    "public.update_staff_notes(uuid, text)": "c1fcc7682dd71df4e494b7c147e33115"
  }';
  v_fn        text;
  v_hash      text;
  v_actual    text;
  v_mismatch  text[] := '{}';
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'bookings' and column_name = 'duration_minutes'
  ) then
    raise exception 'TIKA migration 20261201120000 is already applied';
  end if;

  for v_fn, v_hash in select key, value #>> '{}' from jsonb_each(v_expected) loop
    select md5(btrim(regexp_replace(p.prosrc, '\s+', ' ', 'g')))
      into v_actual
      from pg_proc p
      where p.oid = to_regprocedure(v_fn);
    if v_actual is distinct from v_hash then
      v_mismatch := v_mismatch || v_fn;
    end if;
  end loop;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'bookings'
      and policyname = 'bookings: read own, assigned (staff), all (admin)'
  ) then
    v_mismatch := v_mismatch || 'policy "bookings: read own, assigned (staff), all (admin)"'::text;
  end if;

  if cardinality(v_mismatch) > 0 then
    raise exception 'TIKA migration aborted: these remote objects differ from 20261125000000_initial_schema.sql: %',
      array_to_string(v_mismatch, ', ');
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 1. Business constants (private)
-- ---------------------------------------------------------------------

-- B4: minimum notice for a customer's new booking. Admins are exempt.
-- Keep in sync with the "24 hours" text in bookings_before_write().
create function private.customer_min_lead_time() returns interval
language sql immutable set search_path = ''
as $$ select interval '24 hours' $$;

-- B1: anti-hoarding limits.
create function private.max_active_bookings_per_customer() returns integer
language sql immutable set search_path = ''
as $$ select 4 $$;

create function private.max_pets_per_customer() returns integer
language sql immutable set search_path = ''
as $$ select 10 $$;

-- B8: how long after a completed visit ends its groomer can still see it.
create function private.staff_completed_visibility() returns interval
language sql immutable set search_path = ''
as $$ select interval '7 days' $$;

-- ---------------------------------------------------------------------
-- 2. B7: booked duration stored on the booking
--    Backfilled from the existing schedule. The three user triggers on
--    bookings are disabled ONLY for the backfill so it has no side effects:
--    no updated_at change, no status history rows, no re-validation.
--    ALTER TABLE holds an exclusive lock until COMMIT, so no booking can be
--    written by the API while this runs.
-- ---------------------------------------------------------------------

alter table public.bookings add column duration_minutes integer;

alter table public.bookings disable trigger bookings_before_write;
alter table public.bookings disable trigger bookings_set_updated_at;
alter table public.bookings disable trigger bookings_log_status;

update public.bookings
   set duration_minutes = (extract(epoch from (scheduled_end - scheduled_start)) / 60)::integer;

alter table public.bookings enable trigger bookings_before_write;
alter table public.bookings enable trigger bookings_set_updated_at;
alter table public.bookings enable trigger bookings_log_status;

alter table public.bookings alter column duration_minutes set not null;
alter table public.bookings
  add constraint bookings_duration_minutes_range check (duration_minutes between 15 and 480),
  -- timestamptz - timestamptz is exact (no time zone involved).
  add constraint bookings_duration_matches_schedule
    check (extract(epoch from (scheduled_end - scheduled_start)) = duration_minutes * 60);

comment on column public.bookings.duration_minutes is
  'Duration booked by the customer, copied from services.duration_minutes when the booking is created. Kept when rescheduling.';

-- No INSERT/UPDATE column grant: only the trigger sets it. The existing
-- table-level SELECT grant already covers the new column.

-- ---------------------------------------------------------------------
-- 3. U2: customer-facing note on price adjustments
--    Existing rows keep a NULL note: their internal reason is never shown.
-- ---------------------------------------------------------------------

alter table public.booking_price_adjustments
  add column customer_note text
  check (customer_note is null or char_length(customer_note) between 5 and 300);

comment on column public.booking_price_adjustments.reason is
  'Internal reason (admins only).';
comment on column public.booking_price_adjustments.customer_note is
  'Explanation shown to the customer (optional). Never contains the internal reason.';

-- ---------------------------------------------------------------------
-- 4. Helpers (private)
-- ---------------------------------------------------------------------

-- B3: catalog rules of a service regardless of RLS (customers cannot read
-- inactive services, but their bookings of one must still be reschedulable).
create function private.service_rules(p_service_id uuid)
returns table (price numeric, duration_minutes integer, is_active boolean)
language sql stable security definer set search_path = ''
as $$
  select s.price, s.duration_minutes, s.is_active
  from public.services s
  where s.id = p_service_id
$$;

-- B2: locks the customer's profile FOR SHARE and checks it can book.
-- admin_update_user_access() locks the same row FOR UPDATE, so a booking
-- insert and a deactivation of the same customer run one after the other:
-- either the deactivation cancels the new booking, or the insert sees the
-- account as inactive.
create function private.lock_bookable_customer(p_customer_id uuid) returns boolean
language plpgsql volatile security definer set search_path = ''
as $$
begin
  perform 1
    from public.profiles p
    where p.id = p_customer_id
      and p.is_active
      and p.full_name <> ''
      and p.phone is not null
    for share;
  return found;
end;
$$;

-- B2: same idea for a groomer being assigned while an admin deactivates
-- them or changes their role.
create function private.lock_active_staff(p_staff_id uuid) returns boolean
language plpgsql volatile security definer set search_path = ''
as $$
begin
  perform 1
    from public.profiles p
    where p.id = p_staff_id and p.role = 'staff' and p.is_active
    for share;
  return found;
end;
$$;

-- B1: "active" = still to happen or under way. Same definition as the
-- Upcoming tab of My Bookings (src/pages/account/MyBookings.jsx).
create function private.active_booking_count(p_customer_id uuid) returns integer
language sql stable security definer set search_path = ''
as $$
  select count(*)::integer
  from public.bookings b
  where b.customer_id = p_customer_id
    and (
         b.status in ('on_the_way', 'in_progress')
      or (b.status in ('pending', 'confirmed') and b.scheduled_end > now())
    )
$$;

create function private.pet_count(p_owner_id uuid) returns integer
language sql stable security definer set search_path = ''
as $$
  select count(*)::integer from public.pets p where p.owner_id = p_owner_id
$$;

-- B8: whether the assigned groomer may still see a booking in this state.
-- Pending bookings have no groomer; cancelled ones are never readable
-- directly (see list_my_cancelled_assignments()).
create function private.staff_window_allows(p_status public.booking_status, p_scheduled_end timestamptz)
returns boolean
language sql stable set search_path = ''
as $$
  select p_status in ('confirmed', 'on_the_way', 'in_progress')
      or (p_status = 'completed' and p_scheduled_end > now() - private.staff_completed_visibility())
$$;

-- B3: an inactive service stays readable for the customers who booked it
-- and for the groomer of such a booking (inside the B8 window).
create function private.can_view_booked_service(p_service_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.bookings b
    where b.service_id = p_service_id
      and (
           b.customer_id = private.active_uid()
        or (
              b.assigned_staff_id = (select auth.uid())
          and private.is_staff()
          and private.staff_window_allows(b.status, b.scheduled_end)
        )
      )
  )
$$;

-- B5: number of upcoming moments at which active (non-cancelled) bookings
-- would exceed p_capacity. Overlap peaks happen either now or when a
-- booking starts, so those are the only instants that need checking.
create function private.capacity_conflicts(p_capacity integer) returns integer
language sql stable security definer set search_path = ''
as $$
  select count(distinct t.at)::integer
  from (
    select greatest(b.scheduled_start, now()) as at
    from public.bookings b
    where b.status <> 'cancelled' and b.scheduled_end > now()
  ) t
  where (
    select count(*)
    from public.bookings o
    where o.status <> 'cancelled'
      and o.scheduled_start <= t.at and t.at < o.scheduled_end
  ) > p_capacity
$$;

-- B4: earliest start the current user may book (admins are exempt).
create function private.earliest_new_booking_start() returns timestamptz
language sql stable security definer set search_path = ''
as $$
  select case when private.is_admin() then now() else now() + private.customer_min_lead_time() end
$$;

-- ---------------------------------------------------------------------
-- 5. B5: capacity = number of active groomers (0 when there are none)
-- ---------------------------------------------------------------------

create or replace function private.booking_capacity() returns integer
language sql stable security definer set search_path = ''
as $$
  select count(*)::integer
  from public.profiles
  where role = 'staff' and is_active
$$;

-- ---------------------------------------------------------------------
-- 6. B8: staff visibility window, applied consistently
--    bookings (policy), profiles and pets (staff_can_view_*), internal
--    notes and status history (is_assigned_staff -> can_view_booking).
-- ---------------------------------------------------------------------

create or replace function private.is_assigned_staff(p_booking_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.is_staff() and exists (
    select 1 from public.bookings b
    where b.id = p_booking_id
      and b.assigned_staff_id = (select auth.uid())
      and private.staff_window_allows(b.status, b.scheduled_end)
  )
$$;

create or replace function private.staff_can_view_customer(p_customer_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.is_staff() and exists (
    select 1 from public.bookings b
    where b.customer_id = p_customer_id
      and b.assigned_staff_id = (select auth.uid())
      and private.staff_window_allows(b.status, b.scheduled_end)
  )
$$;

create or replace function private.staff_can_view_pet(p_pet_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.is_staff() and exists (
    select 1 from public.bookings b
    where b.pet_id = p_pet_id
      and b.assigned_staff_id = (select auth.uid())
      and private.staff_window_allows(b.status, b.scheduled_end)
  )
$$;

drop policy "bookings: read own, assigned (staff), all (admin)" on public.bookings;

create policy "bookings: read own, assigned within window (staff), all (admin)"
  on public.bookings for select to authenticated
  using (
    customer_id = (select private.active_uid())
    or (
          assigned_staff_id = (select auth.uid())
      and (select private.is_staff())
      and private.staff_window_allows(status, scheduled_end)
    )
    or (select private.is_admin())
  );

-- B3: inactive services readable only by those who have them in a booking.
-- "not is_active" keeps this policy away from the active catalog, and it
-- is for authenticated users only: the anonymous catalog is unchanged.
create policy "services: inactive services in own or assigned bookings"
  on public.services for select to authenticated
  using (not is_active and private.can_view_booked_service(id));

-- ---------------------------------------------------------------------
-- 7. Trigger functions
-- ---------------------------------------------------------------------

-- B1: pet limit, safe under concurrent inserts for the same owner.
create or replace function private.pets_before_write() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.name  := btrim(new.name);
  new.breed := nullif(btrim(new.breed), '');
  new.notes := nullif(btrim(new.notes), '');

  if tg_op = 'INSERT' then
    -- One insert per owner at a time; the count below runs after the lock
    -- (new snapshot under READ COMMITTED), so it sees committed pets.
    perform pg_advisory_xact_lock(hashtext('tika-owner-pets:' || new.owner_id::text));
    if private.pet_count(new.owner_id) >= private.max_pets_per_customer() then
      raise exception 'You can register up to % pets', private.max_pets_per_customer()
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

-- Central validation for bookings. SECURITY INVOKER (see profiles_before_write).
-- Changes from the initial version are marked with [B1]..[B7].
-- Lock order (always the same, to avoid deadlocks):
--   customer profile (FOR SHARE) -> per-customer advisory lock
--   -> capacity advisory lock (SHARED) -> per-day advisory lock
-- admin_update_user_access() uses the same order: profile (FOR UPDATE)
--   -> capacity advisory lock (EXCLUSIVE).
create or replace function private.bookings_before_write() returns trigger
language plpgsql set search_path = ''
as $$
declare
  v_is_api_user       boolean := current_user in ('anon', 'authenticated');
  v_is_admin          boolean := private.is_admin();
  v_service           record;
  v_service_changed   boolean;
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
    or new.duration_minutes    is distinct from old.duration_minutes   -- [B7]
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
    -- [B2] Locked FOR SHARE: serialized with admin_update_user_access().
    if not private.lock_bookable_customer(new.customer_id) then
      raise exception 'Customer profile must be active and include full name and phone'
        using errcode = '23514';
    end if;

    -- [B1] Active-booking limit (every creator, admins included). The
    -- advisory lock serializes concurrent inserts for the same customer;
    -- the count is a new statement, so it sees bookings committed meanwhile.
    perform pg_advisory_xact_lock(hashtext('tika-customer-bookings:' || new.customer_id::text));
    if private.active_booking_count(new.customer_id) >= private.max_active_bookings_per_customer() then
      raise exception 'You can have up to % active bookings at a time', private.max_active_bookings_per_customer()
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

  -- 4. Price, duration and end time come from the catalog -------------
  v_service_changed  := tg_op = 'INSERT' or new.service_id is distinct from old.service_id;
  v_schedule_changed := v_service_changed or new.scheduled_start is distinct from old.scheduled_start;

  if v_schedule_changed then
    -- [B3] Read through a SECURITY DEFINER helper: RLS hides inactive
    -- services from customers, which used to block their reschedules.
    select r.price, r.duration_minutes, r.is_active
      into v_service
      from private.service_rules(new.service_id) r;

    if not found or (v_service_changed and not v_service.is_active) then
      raise exception 'Service not available' using errcode = '23514';
    end if;

    -- [B7] Price and duration are fixed when the service is chosen; a
    -- reschedule keeps the booked duration even if the catalog changed.
    if v_service_changed then
      new.price            := v_service.price;
      new.duration_minutes := v_service.duration_minutes;
    end if;

    new.scheduled_end := new.scheduled_start + make_interval(mins => new.duration_minutes);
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

    -- [B4] Customers need 24 h notice for new bookings; admins are exempt.
    if tg_op = 'INSERT' and v_is_api_user and not v_is_admin
       and new.scheduled_start < now() + private.customer_min_lead_time() then
      raise exception 'Appointments must be booked at least 24 hours in advance'
        using errcode = '23514';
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

    -- [B5] Capacity lock, SHARED: bookings never wait for each other here,
    -- but they wait while admin_update_user_access() removes a groomer
    -- (EXCLUSIVE), and that change waits for bookings in flight. So the
    -- capacity read below is always the one in force when we commit.
    perform pg_advisory_xact_lock_shared(hashtext('tika-capacity'));

    -- [B5] No active groomers: no bookings at all.
    if private.booking_capacity() = 0 then
      raise exception 'We are not accepting bookings right now. Please try again later.'
        using errcode = '23514';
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
    -- [B2] Locked FOR SHARE: serialized with a deactivation/role change.
    if not private.lock_active_staff(new.assigned_staff_id) then
      raise exception 'Assigned user is not an active staff member' using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- 8. RPC functions
-- ---------------------------------------------------------------------

-- 8.1 B4: availability for a NEW booking. Same signature and grants as
-- before (anon + authenticated); slots inside the 24 h notice window are
-- unavailable for everyone except admins.
create or replace function public.get_slot_availability(p_service_slug text, p_date date, p_times time[])
returns table (slot_time time, available boolean)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_duration   integer;
  v_min_start  timestamptz := private.earliest_new_booking_start();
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
      st.ts >= v_min_start
        and private.is_within_booking_window(st.ts)
        and private.is_within_business_hours(st.ts, st.ts + make_interval(mins => v_duration))
        and private.slot_has_capacity(st.ts, st.ts + make_interval(mins => v_duration), null)
    from unnest(p_times) as t (tm)
    cross join lateral (
      select (p_date + t.tm) at time zone private.business_timezone() as ts
    ) as st;
end;
$$;

-- 8.2 B3/F9: availability for RESCHEDULING an existing booking. Uses the
-- booked duration (works for deactivated services), does not count the
-- booking itself, and applies the same rules as the reschedule:
--   customer: own booking, pending/confirmed, current and new start > 24 h away
--   admin:    any pending/confirmed booking; keeps the groomer, so the
--             groomer must also be free
create function public.get_reschedule_availability(p_booking_id uuid, p_date date, p_times time[])
returns table (slot_time time, available boolean)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_uid        uuid := private.active_uid();
  v_is_admin   boolean := private.is_admin();
  v_booking    public.bookings;
  v_min_start  timestamptz;
begin
  if coalesce(cardinality(p_times), 0) > 48 then
    raise exception 'Too many slots requested' using errcode = '22023';
  end if;
  if v_uid is null then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  select * into v_booking from public.bookings b where b.id = p_booking_id;

  -- Same message whether the booking does not exist or is someone else's.
  if not found or not (v_is_admin or v_booking.customer_id = v_uid) then
    raise exception 'Booking not found' using errcode = 'P0002';
  end if;

  if v_booking.status not in ('pending', 'confirmed')
     or (not v_is_admin and v_booking.scheduled_start < now() + private.customer_change_cutoff()) then
    raise exception 'This booking can no longer be modified' using errcode = '22023';
  end if;

  v_min_start := case when v_is_admin then now() else now() + private.customer_change_cutoff() end;

  return query
    select
      t.tm,
      st.ts >= v_min_start
        and private.is_within_booking_window(st.ts)
        and private.is_within_business_hours(st.ts, st.te)
        and private.slot_has_capacity(st.ts, st.te, v_booking.id)
        -- the same pet cannot be in two places
        and not exists (
          select 1 from public.bookings o
          where o.pet_id = v_booking.pet_id and o.id <> v_booking.id and o.status <> 'cancelled'
            and tstzrange(o.scheduled_start, o.scheduled_end, '[)') && tstzrange(st.ts, st.te, '[)')
        )
        -- an admin reschedule keeps the assigned groomer
        and (
          not v_is_admin or v_booking.assigned_staff_id is null or not exists (
            select 1 from public.bookings o
            where o.assigned_staff_id = v_booking.assigned_staff_id and o.id <> v_booking.id
              and o.status <> 'cancelled'
              and tstzrange(o.scheduled_start, o.scheduled_end, '[)') && tstzrange(st.ts, st.te, '[)')
          )
        )
    from unnest(p_times) as t (tm)
    cross join lateral (
      select (p_date + t.tm) at time zone private.business_timezone() as ts
    ) as s0
    cross join lateral (
      select s0.ts, s0.ts + make_interval(mins => v_booking.duration_minutes) as te
    ) as st;
end;
$$;

-- 8.3 B8: internal notes only inside the staff visibility window.
create or replace function public.update_staff_notes(p_booking_id uuid, p_notes text)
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

  if not found or (v_role = 'staff' and not private.is_assigned_staff(p_booking_id)) then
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

-- 8.4 B8: cancellations of the groomer's visits, until the planned end.
-- Only schedule data: no customer, pet, address or notes.
create function public.list_my_cancelled_assignments()
returns table (
  booking_id       uuid,
  booking_code     text,
  service_name     text,
  scheduled_start  timestamptz,
  scheduled_end    timestamptz,
  cancelled_at     timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select b.id, b.booking_code, s.name, b.scheduled_start, b.scheduled_end, b.cancelled_at
  from public.bookings b
  join public.services s on s.id = b.service_id
  where private.is_staff()
    and b.assigned_staff_id = (select auth.uid())
    and b.status = 'cancelled'
    and b.scheduled_end > now()
  order by b.scheduled_start
$$;

-- 8.5 U2: price adjustment with an optional customer-facing note. The
-- function is recreated because its argument list changes; the new
-- argument has a default, so callers that send three arguments (the
-- currently deployed frontend) keep working.
drop function public.admin_adjust_booking_price(uuid, numeric, text);

create function public.admin_adjust_booking_price(
  p_booking_id uuid, p_new_price numeric, p_reason text, p_customer_note text default null
) returns public.booking_summary
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid      uuid := private.active_uid();
  v_reason   text := btrim(coalesce(p_reason, ''));
  v_note     text := nullif(btrim(coalesce(p_customer_note, '')), '');
  v_booking  public.bookings;
  v_result   public.booking_summary;
begin
  if not private.is_admin() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  if char_length(v_reason) < 5 or char_length(v_reason) > 500 then
    raise exception 'A reason between 5 and 500 characters is required' using errcode = '22023';
  end if;

  if v_note is not null and (char_length(v_note) < 5 or char_length(v_note) > 300) then
    raise exception 'The message for the customer must be between 5 and 300 characters' using errcode = '22023';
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

  insert into public.booking_price_adjustments (booking_id, old_price, new_price, reason, customer_note, adjusted_by)
  values (p_booking_id, v_booking.price, p_new_price, v_reason, v_note, v_uid);

  update public.bookings set price = p_new_price where id = p_booking_id
  returning id, booking_code, status, price, scheduled_start, scheduled_end
  into v_result;

  return v_result;
end;
$$;

-- 8.6 U2: what the customer may see about price changes of their own
-- booking. Never returns the internal reason or who made the change.
-- Someone else's booking simply returns no rows.
create function public.get_my_price_adjustments(p_booking_id uuid)
returns table (old_price numeric, new_price numeric, customer_note text, adjusted_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select a.old_price, a.new_price, a.customer_note, a.adjusted_at
  from public.booking_price_adjustments a
  join public.bookings b on b.id = a.booking_id
  where a.booking_id = p_booking_id
    and b.customer_id = private.active_uid()
  order by a.adjusted_at, a.id
$$;

-- 8.7 B2/B5: account changes. Same signature and result as before.
--   * Deactivating an account cancels its future pending/confirmed
--     bookings; refused while it has a visit under way.
--   * Removing a groomer (deactivation or role change) is refused when it
--     would leave any upcoming moment with more active bookings than
--     active groomers, so capacity is never exceeded. The EXCLUSIVE
--     capacity lock makes this check race-free against new bookings.
create or replace function public.admin_update_user_access(
  p_user_id uuid, p_role public.app_role, p_is_active boolean
) returns table (id uuid, role public.app_role, is_active boolean)
language plpgsql security definer set search_path = ''
as $$
declare
  v_admin_id          uuid := private.active_uid();
  v_profile           public.profiles;
  v_removes_groomer   boolean;
  v_conflicts         integer;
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

  -- FOR UPDATE waits for any booking insert holding this profile FOR SHARE
  -- (bookings_before_write), so the statements below see that booking.
  select * into v_profile from public.profiles p where p.id = p_user_id for update;
  if not found then
    raise exception 'User not found' using errcode = 'P0002';
  end if;

  v_removes_groomer := v_profile.role = 'staff' and v_profile.is_active
                       and (p_role <> 'staff' or not p_is_active);

  -- Same lock order as bookings_before_write: profile, then capacity.
  -- Waits for bookings in flight; new bookings wait until we commit.
  if v_removes_groomer then
    perform pg_advisory_xact_lock(hashtext('tika-capacity'));
  end if;

  if not p_is_active and exists (
    select 1 from public.bookings b
    where b.customer_id = p_user_id and b.status in ('on_the_way', 'in_progress')
  ) then
    raise exception 'This customer has a service in progress' using errcode = '22023';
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

  -- [B2] Future pending/confirmed bookings of a deactivated account are
  -- cancelled (logical cancellation, logged in the status history).
  if not p_is_active then
    update public.bookings b
       set status = 'cancelled',
           cancelled_at = now(),
           cancelled_by = v_admin_id,
           cancellation_reason = 'Account deactivated'
     where b.customer_id = p_user_id
       and b.status in ('pending', 'confirmed')
       and b.scheduled_end > now();
  end if;

  -- [B5] Capacity after the change = current capacity - 1.
  if v_removes_groomer then
    v_conflicts := private.capacity_conflicts(private.booking_capacity() - 1);
    if v_conflicts > 0 then
      raise exception 'Removing this groomer would leave % upcoming time slot(s) with more bookings than available groomers. Reschedule or cancel those bookings first.',
        v_conflicts using errcode = '22023';
    end if;
  end if;

  update public.profiles p
     set role = p_role, is_active = p_is_active
   where p.id = p_user_id;

  return query select p_user_id, p_role, p_is_active;
end;
$$;

-- ---------------------------------------------------------------------
-- 9. Explicit privileges (same restrictive model as the initial migration)
--    CREATE OR REPLACE keeps the existing grants of replaced functions.
-- ---------------------------------------------------------------------

revoke all on function
  private.customer_min_lead_time(),
  private.max_active_bookings_per_customer(),
  private.max_pets_per_customer(),
  private.staff_completed_visibility(),
  private.service_rules(uuid),
  private.lock_bookable_customer(uuid),
  private.lock_active_staff(uuid),
  private.active_booking_count(uuid),
  private.pet_count(uuid),
  private.staff_window_allows(public.booking_status, timestamptz),
  private.can_view_booked_service(uuid),
  private.capacity_conflicts(integer),
  private.earliest_new_booking_start()
  from public, anon, authenticated;

-- Called from RLS policies or SECURITY INVOKER triggers, so the caller
-- needs EXECUTE. The private schema is not exposed through the Data API.
grant execute on function
  private.customer_min_lead_time(),
  private.max_active_bookings_per_customer(),
  private.max_pets_per_customer(),
  private.staff_completed_visibility(),
  private.service_rules(uuid),
  private.lock_bookable_customer(uuid),
  private.lock_active_staff(uuid),
  private.active_booking_count(uuid),
  private.pet_count(uuid),
  private.staff_window_allows(public.booking_status, timestamptz),
  private.can_view_booked_service(uuid),
  private.booking_capacity()
  to authenticated;
-- private.earliest_new_booking_start() and private.capacity_conflicts()
-- are only used inside SECURITY DEFINER RPCs and stay without grants.

revoke all on function
  public.get_reschedule_availability(uuid, date, time[]),
  public.list_my_cancelled_assignments(),
  public.admin_adjust_booking_price(uuid, numeric, text, text),
  public.get_my_price_adjustments(uuid)
  from public, anon, authenticated;

grant execute on function
  public.get_reschedule_availability(uuid, date, time[]),
  public.list_my_cancelled_assignments(),
  public.admin_adjust_booking_price(uuid, numeric, text, text),
  public.get_my_price_adjustments(uuid)
  to authenticated;

-- New RPCs visible to the Data API without waiting for the cache refresh.
notify pgrst, 'reload schema';

commit;
