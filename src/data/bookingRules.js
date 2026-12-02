/**
 * Booking rules added by supabase/migrations/20261201120000_booking_rules_hardening.sql,
 * mirrored for the UI. The database enforces every one of them; the values
 * here only let the screens explain the rules and avoid offering actions the
 * database would reject. Each constant names the SQL function it mirrors, and
 * tests/unit/bookingRules.test.mjs fails if the two drift apart.
 *
 * All calendar rules use Virginia time (America/New_York, DST included).
 */
import { to24h, toVirginiaIsoDate, virginiaTimeToDate } from '../lib/format.js'

const HOUR_MS = 60 * 60 * 1000

// private.customer_min_lead_time(): notice a customer needs for a NEW booking.
export const CUSTOMER_MIN_LEAD_MS = 24 * HOUR_MS
// private.max_active_bookings_per_customer()
export const MAX_ACTIVE_BOOKINGS = 4
// private.max_pets_per_customer()
export const MAX_PETS = 10
// private.staff_completed_visibility(): days a groomer still sees a completed visit.
export const STAFF_COMPLETED_VISIBILITY_DAYS = 7
// public.admin_adjust_booking_price(): p_reason and p_customer_note lengths.
export const ADJUSTMENT_REASON_LIMITS = { min: 5, max: 500 }
export const CUSTOMER_NOTE_LIMITS = { min: 5, max: 300 }

const IN_SERVICE_STATUSES = ['on_the_way', 'in_progress']
const NOT_STARTED_STATUSES = ['pending', 'confirmed']

/**
 * private.active_booking_count(): a visit under way, or a pending/confirmed
 * one that has not ended yet. Also the definition of "Upcoming" in My Bookings.
 */
export function isActiveBooking(booking, now = Date.now()) {
  if (IN_SERVICE_STATUSES.includes(booking.status)) return true
  return NOT_STARTED_STATUSES.includes(booking.status) && new Date(booking.scheduled_end).getTime() > now
}

export function countActiveBookings(bookings, now = Date.now()) {
  return bookings.filter((b) => isActiveBooking(b, now)).length
}

/** True only when the count is known and has reached the limit. */
export function activeLimitReached(count) {
  return Number.isFinite(count) && count >= MAX_ACTIVE_BOOKINGS
}

/** private.earliest_new_booking_start(): admins are exempt from the notice. */
export function earliestNewBookingStart({ isAdmin = false, now = Date.now() } = {}) {
  return isAdmin ? now : now + CUSTOMER_MIN_LEAD_MS
}

/** Instant (ms) at which a slot ('09:00 AM') starts on a Virginia date. */
export function slotStartMs(isoDate, slot) {
  return virginiaTimeToDate(isoDate, to24h(slot).slice(0, 5)).getTime()
}

/** Same comparison as the database: `start >= earliest`. */
export function isSlotOnOrAfter(isoDate, slot, earliestMs) {
  return slotStartMs(isoDate, slot) >= earliestMs
}

/**
 * Turns slots that start before `earliestMs` into unavailable ones. Slots
 * the server already marked unavailable stay unavailable.
 */
export function applyEarliestStart(availability, isoDate, slots, earliestMs) {
  if (earliestMs == null || !isoDate) return availability
  const result = { ...availability }
  for (const slot of slots) {
    if (!isSlotOnOrAfter(isoDate, slot, earliestMs)) result[slot] = false
  }
  return result
}

/** Virginia calendar date of the earliest bookable instant. */
export function minBookableIsoDate(earliestMs) {
  return toVirginiaIsoDate(earliestMs)
}

/**
 * Booked duration in minutes. Equal to bookings.duration_minutes (the
 * bookings_duration_matches_schedule CHECK), so it also works on a database
 * without that column.
 */
export function bookedDurationMinutes(booking) {
  return Math.round((new Date(booking.scheduled_end) - new Date(booking.scheduled_start)) / 60000)
}

// 90 -> '1 h 30 min', 60 -> '1 h', 45 -> '45 min'. A number and its unit are
// joined by a non-breaking space (U+00A0), so '1 h' never wraps as '1' / 'h'.
const NBSP = '\u00a0'
export function formatDuration(minutes) {
  if (!Number.isFinite(minutes) || minutes <= 0) return ''
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return [h && `${h}${NBSP}h`, m && `${m}${NBSP}min`].filter(Boolean).join(' ')
}

/**
 * Statuses a groomer can receive under the booking rules: pending bookings
 * have no groomer, and cancelled ones are only listed without personal data
 * (list_my_cancelled_assignments).
 */
export const STAFF_VISIBLE_STATUSES = ['confirmed', 'on_the_way', 'in_progress', 'completed']
