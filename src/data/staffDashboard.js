/**
 * List logic of the Staff Portal, kept free of React so it can be tested in
 * Node (tests/unit/staffDashboard.test.mjs).
 *
 * A groomer's list has two sources:
 *   - the bookings table (RLS: assigned visits inside the staff window,
 *     with the pet and customer data needed for the visit);
 *   - list_my_cancelled_assignments(): their cancelled visits that have not
 *     ended yet, with schedule data ONLY (no customer, pet or address).
 * Cancelled visits are "restricted" entries: shown in the list, never with
 * personal data, never with actions.
 */
import { STATUS_OPTIONS } from './bookingStatus.js'
import { STAFF_VISIBLE_STATUSES } from './bookingRules.js'

// Upcoming lists work still to do: finished and cancelled visits are left out.
export const UPCOMING_EXCLUDED_STATUSES = ['cancelled', 'completed']

// Ranges in which a groomer's cancelled visits are listed. Upcoming is work
// still to do, and Past can never contain them (the RPC only returns visits
// that have not ended).
const RANGES_WITH_CANCELLED = ['all', 'today']
export const rangeShowsCancelled = (range) => RANGES_WITH_CANCELLED.includes(range)

/** Row of list_my_cancelled_assignments() -> restricted list entry. */
export function normalizeCancelledAssignment(row) {
  return {
    id: row.booking_id,
    booking_code: row.booking_code,
    status: 'cancelled',
    scheduled_start: row.scheduled_start,
    scheduled_end: row.scheduled_end,
    cancelled_at: row.cancelled_at,
    service: { name: row.service_name },
    restricted: true,
  }
}

const startMs = (b) => new Date(b.scheduled_start).getTime()

/**
 * Entries shown for a range.
 *   bookings:  rows from the bookings table (already narrowed to the range)
 *   cancelled: rows of list_my_cancelled_assignments(), or null when not
 *              available (admin, older database, not loaded)
 *   bounds:    { from, to } Date bounds of the range (null = open)
 *   ascending: order of the range (same as its database query)
 */
export function buildStaffList({ bookings, cancelled, range, bounds = {}, ascending = true, statusFilter = '', search = '' }) {
  let entries = bookings
  if (Array.isArray(cancelled) && rangeShowsCancelled(range)) {
    const known = new Set(bookings.map((b) => b.id))
    const fromMs = bounds.from ? bounds.from.getTime() : null
    const toMs = bounds.to ? bounds.to.getTime() : null
    const extra = cancelled
      .map(normalizeCancelledAssignment)
      .filter((b) => !known.has(b.id))
      .filter((b) => (fromMs == null || startMs(b) >= fromMs) && (toMs == null || startMs(b) < toMs))
    if (extra.length) {
      entries = [...bookings, ...extra].sort((a, b) => (ascending ? startMs(a) - startMs(b) : startMs(b) - startMs(a)))
    }
  }

  const term = search.trim().toLowerCase()
  return entries.filter((b) => {
    if (statusFilter && b.status !== statusFilter) return false
    if (!term) return true
    return [b.booking_code, b.pet?.name, b.customer?.full_name, b.address_line, b.service?.name]
      .filter(Boolean)
      .some((v) => v.toLowerCase().includes(term))
  })
}

/**
 * Status filter options. `staffWindow` = a groomer on a database that
 * enforces the staff visibility window: pending never applies to them, and
 * cancelled only where their cancelled visits are listed.
 */
export function statusOptionsFor({ range, staffWindow }) {
  return STATUS_OPTIONS.filter((o) => {
    if (range === 'upcoming' && UPCOMING_EXCLUDED_STATUSES.includes(o.value)) return false
    if (!staffWindow) return true
    if (o.value === 'cancelled') return rangeShowsCancelled(range)
    return STAFF_VISIBLE_STATUSES.includes(o.value)
  })
}
