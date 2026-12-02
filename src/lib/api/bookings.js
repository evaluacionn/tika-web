import { supabase } from '../supabase.js'
import { to24h } from '../format.js'
import { FeatureUnavailableError, callWithLegacyFallback, isMissingFunction, selectWithOptionalColumn } from '../schemaSupport.js'

// Columns a customer may read on their own bookings (no internal notes:
// those live in booking_staff_notes, which customers cannot read).
const BOOKING_COLUMNS = `
  id, booking_code, status, price, scheduled_start, scheduled_end,
  address_line, address_apt, city, state, zip, customer_notes,
  cancelled_at, cancellation_reason, created_at, customer_id, assigned_staff_id,
  service:services(name, slug, duration_label),
  pet:pets(id, name, breed, age_years, size, temperament, notes)
`

// The dashboard additionally embeds the customer contact and the groomer.
// bookings has three FKs to profiles, so the embed names the FK explicitly.
const DASHBOARD_COLUMNS = `${BOOKING_COLUMNS},
  customer:profiles!bookings_customer_id_fkey(full_name, phone, email),
  staff:profiles!bookings_assigned_staff_id_fkey(id, full_name)
`

// --- availability -----------------------------------------------------------

// Map of slot ('09:00 AM') -> available (boolean). Advisory only: the
// database re-checks capacity when the booking is inserted.
export async function getSlotAvailability(serviceSlug, isoDate, slots) {
  const { data, error } = await supabase.rpc('get_slot_availability', {
    p_service_slug: serviceSlug,
    p_date: isoDate,
    p_times: slots,
  })
  if (error) throw error
  return toAvailabilityMap(data, slots)
}

function toAvailabilityMap(rows, slots) {
  const byTime = Object.fromEntries(rows.map((row) => [row.slot_time, row.available]))
  return Object.fromEntries(slots.map((slot) => [slot, Boolean(byTime[to24h(slot)])]))
}

/**
 * Availability for moving an existing booking: uses its booked duration,
 * ignores the booking itself and applies the reschedule rules (works for
 * services that are no longer offered). On a database without the
 * booking-rules migration it falls back to get_slot_availability(), the
 * previous behaviour. Resolves to { availability, legacy }.
 */
export async function getRescheduleAvailability(bookingId, isoDate, slots, { fallbackServiceSlug } = {}) {
  const { data, legacy } = await callWithLegacyFallback(
    () => supabase.rpc('get_reschedule_availability', { p_booking_id: bookingId, p_date: isoDate, p_times: slots }),
    'get_reschedule_availability',
    async () => {
      if (!fallbackServiceSlug) throw new Error("We couldn't check availability right now.")
      return getSlotAvailability(fallbackServiceSlug, isoDate, slots)
    }
  )
  return { availability: legacy ? data : toAvailabilityMap(data, slots), legacy }
}

// --- customer -------------------------------------------------------------

// Price, status, owner and booking code are set by the database.
export async function createBooking({ petId, serviceSlug, isoDate, time, address, apt, zip }) {
  const { data, error } = await supabase.rpc('create_booking', {
    p_pet_id: petId,
    p_service_slug: serviceSlug,
    p_date: isoDate,
    p_time: time,
    p_address_line: address,
    p_zip: zip,
    p_address_apt: apt || null,
  })
  if (error) throw error
  return data
}

export async function listMyBookings(userId) {
  const { data, error } = await supabase
    .from('bookings')
    .select(BOOKING_COLUMNS)
    .eq('customer_id', userId)
    .order('scheduled_start', { ascending: false })
  if (error) throw error
  return data
}

export async function getMyBooking(userId, bookingId) {
  const { data, error } = await supabase
    .from('bookings')
    .select(BOOKING_COLUMNS)
    .eq('id', bookingId)
    .eq('customer_id', userId)
    .maybeSingle()
  if (error) throw error
  return data
}

export async function cancelBooking(bookingId, reason) {
  const { data, error } = await supabase.rpc('cancel_booking', { p_booking_id: bookingId, p_reason: reason || null })
  if (error) throw error
  return data
}

export async function rescheduleBooking(bookingId, isoDate, time) {
  const { data, error } = await supabase.rpc('reschedule_booking', {
    p_booking_id: bookingId,
    p_date: isoDate,
    p_time: time,
  })
  if (error) throw error
  return data
}

// Address columns are the only booking fields customers may update directly.
export async function updateBookingAddress(bookingId, { address, apt, zip }) {
  const { data, error } = await supabase
    .from('bookings')
    .update({ address_line: address.trim(), address_apt: apt?.trim() || null, zip: zip.trim() })
    .eq('id', bookingId)
    .select('id')
  if (error) throw error
  if (data.length === 0) throw new Error('This booking can no longer be modified.')
}

/**
 * Price changes of the customer's own booking: amounts, date and the message
 * TIKA wrote for the customer. Never the internal reason or who made it.
 * Resolves to null when the database does not offer it yet.
 */
export async function getMyPriceAdjustments(bookingId) {
  const { data, legacy } = await callWithLegacyFallback(
    () => supabase.rpc('get_my_price_adjustments', { p_booking_id: bookingId }),
    'get_my_price_adjustments',
    async () => null
  )
  return legacy ? null : data
}

export async function getStatusHistory(bookingId) {
  const { data, error } = await supabase
    .from('booking_status_history')
    .select('id, from_status, to_status, changed_at')
    .eq('booking_id', bookingId)
    .order('changed_at')
  if (error) throw error
  return data
}

// --- staff / admin ------------------------------------------------------------

// RLS returns only the assigned bookings to staff and every booking to admins.
// `excludeStatuses` only narrows the list (e.g. Upcoming hides cancelled ones);
// it is not an access rule.
export async function listDashboardBookings({ from, to, ascending = true, limit = 200, excludeStatuses = [] } = {}) {
  let query = supabase.from('bookings').select(DASHBOARD_COLUMNS).order('scheduled_start', { ascending }).limit(limit)
  if (from) query = query.gte('scheduled_start', from.toISOString())
  if (to) query = query.lt('scheduled_start', to.toISOString())
  if (excludeStatuses.length) query = query.not('status', 'in', `(${excludeStatuses.join(',')})`)
  const { data, error } = await query
  if (error) throw error
  return data
}

/**
 * Groomer only: visits of theirs that were cancelled and have not ended yet,
 * with schedule data only (no customer, pet or address). Resolves to null
 * when the database does not offer it yet.
 */
export async function listMyCancelledAssignments() {
  const { data, legacy } = await callWithLegacyFallback(
    () => supabase.rpc('list_my_cancelled_assignments'),
    'list_my_cancelled_assignments',
    async () => null
  )
  return legacy ? null : data
}

export async function setBookingStatus(bookingId, status) {
  const { data, error } = await supabase.rpc('set_booking_status', { p_booking_id: bookingId, p_status: status })
  if (error) throw error
  return data
}

export async function getStaffNotes(bookingId) {
  const { data, error } = await supabase
    .from('booking_staff_notes')
    .select('notes, updated_at')
    .eq('booking_id', bookingId)
    .maybeSingle()
  if (error) throw error
  return data
}

export async function updateStaffNotes(bookingId, notes) {
  const { data, error } = await supabase.rpc('update_staff_notes', { p_booking_id: bookingId, p_notes: notes })
  if (error) throw error
  return data
}

export async function assignBooking(bookingId, staffId) {
  const { data, error } = await supabase.rpc('assign_booking', { p_booking_id: bookingId, p_staff_id: staffId || null })
  if (error) throw error
  return data
}

/**
 * Audited price change. `reason` is internal; `customerNote` (optional) is
 * shown to the customer. Without a note only the three original arguments
 * are sent, which every database version accepts. With a note, a database
 * that does not support it makes the whole operation fail: the price is not
 * changed and the message is never dropped silently.
 */
export async function adjustBookingPrice(bookingId, newPrice, reason, customerNote = '') {
  const note = customerNote?.trim() ?? ''
  const args = { p_booking_id: bookingId, p_new_price: newPrice, p_reason: reason }
  if (note) args.p_customer_note = note
  const { data, error } = await supabase.rpc('admin_adjust_booking_price', args)
  if (error) {
    if (note && isMissingFunction(error, 'admin_adjust_booking_price')) {
      throw new FeatureUnavailableError(
        'Messages for the customer are not available yet, so the price was not changed. Remove the message to apply the adjustment without it.'
      )
    }
    throw error
  }
  return data
}

const ADJUSTMENT_COLUMNS = 'id, old_price, new_price, reason, adjusted_at, adjuster:profiles!booking_price_adjustments_adjusted_by_fkey(full_name)'

/**
 * Admin view of a booking's price changes, including the internal reason.
 * Resolves to { rows, customerNoteSupported }: the customer_note column only
 * exists once the booking-rules migration is applied.
 */
export async function listPriceAdjustments(bookingId) {
  const { data, legacy } = await selectWithOptionalColumn(
    (columns) => supabase.from('booking_price_adjustments').select(columns).eq('booking_id', bookingId).order('adjusted_at'),
    `${ADJUSTMENT_COLUMNS}, customer_note`,
    ADJUSTMENT_COLUMNS,
    'customer_note'
  )
  return { rows: data, customerNoteSupported: !legacy }
}

export async function listActiveStaff() {
  const { data, error } = await supabase
    .from('profiles')
    .select('id, full_name, email')
    .eq('role', 'staff')
    .eq('is_active', true)
    .order('full_name')
  if (error) throw error
  return data
}
