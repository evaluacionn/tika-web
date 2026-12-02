-- =====================================================================
-- TIKA — Rollback of supabase/migrations/20261201120000_booking_rules_hardening.sql
--
-- Restores every function and policy replaced by that migration to its
-- definition in 20261125000000_initial_schema.sql (copied verbatim) and
-- removes the objects it added. Run as a whole: it is a single transaction.
--
-- WHAT IS LOST (cannot be restored automatically)
--   * booking_price_adjustments.customer_note: the messages written for
--     customers are deleted with the column. Export them first if needed:
--       select id, booking_id, customer_note from public.booking_price_adjustments
--       where customer_note is not null;
--   * bookings.duration_minutes: dropped. scheduled_end is kept, so no
--     schedule changes; later reschedules use the catalog duration again.
--
-- WHAT IS NOT UNDONE (data changes made while the migration was active)
--   * Bookings cancelled because their account was deactivated stay
--     cancelled (status, cancelled_at, cancelled_by, reason 'Account
--     deactivated' and their status-history rows). Restoring them is a
--     business decision: re-create the booking instead of editing history.
--       select id, customer_id, scheduled_start from public.bookings
--       where cancellation_reason = 'Account deactivated';
--   * Bookings created, rejected or limited under the new rules are not
--     revisited.
--
-- AFTER THE ROLLBACK the deployed frontend keeps working: the Phase 1/2
-- frontend never calls the RPCs removed here, and the Phase 3 frontend
-- detects that they are missing and falls back to the previous behaviour
-- (verified with supabase/tests/api/frontend-compat.test.mjs on both
-- database versions). A price change WITH a customer message then fails
-- explicitly instead of dropping the message.
-- =====================================================================

begin;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'bookings' and column_name = 'duration_minutes'
  ) then
    raise exception 'Migration 20261201120000 is not applied: nothing to roll back';
  end if;
end;
$$;

-- 1. Policies ----------------------------------------------------------

drop policy "services: inactive services in own or assigned bookings" on public.services;
drop policy "bookings: read own, assigned within window (staff), all (admin)" on public.bookings;

create policy "bookings: read own, assigned (staff), all (admin)"
  on public.bookings for select to authenticated
  using (
    customer_id = (select private.active_uid())
    or (assigned_staff_id = (select auth.uid()) and (select private.is_staff()))
    or (select private.is_admin())
  );

-- 2. RPCs added by the migration ---------------------------------------

drop function public.get_reschedule_availability(uuid, date, time[]);
drop function public.list_my_cancelled_assignments();
drop function public.get_my_price_adjustments(uuid);

-- 3. admin_adjust_booking_price: back to three arguments ----------------

drop function public.admin_adjust_booking_price(uuid, numeric, text, text);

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

revoke all on function public.admin_adjust_booking_price(uuid, numeric, text) from public, anon, authenticated;
grant execute on function public.admin_adjust_booking_price(uuid, numeric, text) to authenticated;

-- 4. Original definitions (CREATE OR REPLACE keeps their grants) --------

create or replace function private.booking_capacity() returns integer
language sql stable security definer set search_path = ''
as $$
  select greatest(1, count(*))::integer
  from public.profiles
  where role = 'staff' and is_active
$$;

create or replace function private.is_assigned_staff(p_booking_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.is_staff() and exists (
    select 1 from public.bookings b
    where b.id = p_booking_id
      and b.assigned_staff_id = (select auth.uid())
  )
$$;

create or replace function private.staff_can_view_customer(p_customer_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.is_staff() and exists (
    select 1 from public.bookings b
    where b.customer_id = p_customer_id
      and b.assigned_staff_id = (select auth.uid())
      and b.status <> 'cancelled'
  )
$$;

create or replace function private.staff_can_view_pet(p_pet_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.is_staff() and exists (
    select 1 from public.bookings b
    where b.pet_id = p_pet_id
      and b.assigned_staff_id = (select auth.uid())
      and b.status <> 'cancelled'
  )
$$;

create or replace function private.pets_before_write() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.name  := btrim(new.name);
  new.breed := nullif(btrim(new.breed), '');
  new.notes := nullif(btrim(new.notes), '');
  return new;
end;
$$;

create or replace function private.bookings_before_write() returns trigger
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

create or replace function public.get_slot_availability(p_service_slug text, p_date date, p_times time[])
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

create or replace function public.admin_update_user_access(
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

-- booking_capacity() had no EXECUTE grant originally.
revoke all on function private.booking_capacity() from public, anon, authenticated;

-- 5. Columns and constraints --------------------------------------------

alter table public.bookings
  drop constraint bookings_duration_matches_schedule,
  drop constraint bookings_duration_minutes_range,
  drop column duration_minutes;

alter table public.booking_price_adjustments drop column customer_note;
comment on column public.booking_price_adjustments.reason is null;

-- 6. Helpers added by the migration -------------------------------------

drop function private.earliest_new_booking_start();
drop function private.capacity_conflicts(integer);
drop function private.can_view_booked_service(uuid);
drop function private.staff_window_allows(public.booking_status, timestamptz);
drop function private.pet_count(uuid);
drop function private.active_booking_count(uuid);
drop function private.lock_active_staff(uuid);
drop function private.lock_bookable_customer(uuid);
drop function private.service_rules(uuid);
drop function private.staff_completed_visibility();
drop function private.max_pets_per_customer();
drop function private.max_active_bookings_per_customer();
drop function private.customer_min_lead_time();

notify pgrst, 'reload schema';

commit;
