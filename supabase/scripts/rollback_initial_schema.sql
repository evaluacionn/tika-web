-- =====================================================================
-- TIKA — Rollback of supabase/migrations/20261125000000_initial_schema.sql
--
-- DESTRUCTIVE: drops every TIKA table and all of its data (profiles, pets,
-- bookings, audit). auth.users is NOT touched. Use only on a project
-- where the migration failed halfway or must be re-applied from scratch.
-- The btree_gist extension is left installed (it may be used elsewhere).
-- =====================================================================

begin;

drop trigger if exists on_auth_user_created on auth.users;
drop trigger if exists on_auth_user_email_changed on auth.users;

drop function if exists public.get_my_access();
drop function if exists public.create_booking(uuid, text, date, time, text, text, text, text, text);
drop function if exists public.reschedule_booking(uuid, date, time);
drop function if exists public.cancel_booking(uuid, text);
drop function if exists public.set_booking_status(uuid, public.booking_status);
drop function if exists public.update_staff_notes(uuid, text);
drop function if exists public.assign_booking(uuid, uuid);
drop function if exists public.admin_adjust_booking_price(uuid, numeric, text);
drop function if exists public.admin_update_user_access(uuid, public.app_role, boolean);
drop function if exists public.get_slot_availability(text, date, time[]);

drop table if exists public.booking_price_adjustments;
drop table if exists public.booking_status_history;
drop table if exists public.booking_staff_notes;
drop table if exists public.bookings;
drop table if exists public.pets;
drop table if exists public.services;
drop table if exists public.profiles;

drop schema if exists private cascade;

drop type if exists public.booking_summary;
drop type if exists public.booking_status;
drop type if exists public.pet_temperament;
drop type if exists public.pet_size;
drop type if exists public.app_role;

commit;
