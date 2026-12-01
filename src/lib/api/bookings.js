import { supabase } from '../supabase.js'
import { to24h } from '../format.js'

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
  const byTime = Object.fromEntries(data.map((row) => [row.slot_time, row.available]))
  return Object.fromEntries(slots.map((slot) => [slot, Boolean(byTime[to24h(slot)])]))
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

export async function adjustBookingPrice(bookingId, newPrice, reason) {
  const { data, error } = await supabase.rpc('admin_adjust_booking_price', {
    p_booking_id: bookingId,
    p_new_price: newPrice,
    p_reason: reason,
  })
  if (error) throw error
  return data
}

export async function listPriceAdjustments(bookingId) {
  const { data, error } = await supabase
    .from('booking_price_adjustments')
    .select('id, old_price, new_price, reason, adjusted_at, adjuster:profiles!booking_price_adjustments_adjusted_by_fkey(full_name)')
    .eq('booking_id', bookingId)
    .order('adjusted_at')
  if (error) throw error
  return data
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
