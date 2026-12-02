/**
 * Turns Supabase / PostgREST / Postgres errors into short English messages
 * for the UI. Database-raised business messages (e.g. "This time slot is no
 * longer available") are already user-facing and are passed through.
 */

const CONSTRAINT_MESSAGES = {
  bookings_no_pet_overlap: 'This pet already has an appointment that overlaps that time.',
  bookings_no_staff_overlap: 'This groomer already has an appointment that overlaps that time.',
  bookings_pet_id_fkey: 'This pet has booking history and cannot be deleted.',
  bookings_service_id_fkey: 'This service has bookings and cannot be deleted. Deactivate it instead.',
  services_slug_key: 'Another service already uses that slug.',
  profiles_phone_check: 'Enter a valid 10-digit US phone number, e.g. (555) 123-4567.',
}

const TECHNICAL_RE = /violates|constraint|syntax|column|relation|function|schema|JWT|PGRST|duplicate key|null value/i

// Business rules of migration 20261201120000 that screens react to with a
// specific action (e.g. a link to My Bookings). Matched on the message the
// database raises, which is stable and already user-facing.
const BOOKING_RULE_PATTERNS = [
  ['lead_time', /booked at least 24 hours in advance/i],
  ['reschedule_lead_time', /moved to a time more than 24 hours away/i],
  ['active_limit', /You can have up to \d+ active bookings/i],
  ['pet_limit', /You can register up to \d+ pets/i],
  ['no_capacity', /not accepting bookings right now/i],
  ['slot_taken', /time slot is no longer available|overlaps that time/i],
  ['not_modifiable', /can no longer be modified/i],
  ['not_found', /^Booking not found$/i],
  ['groomer_capacity', /Removing this groomer would leave/i],
  ['service_in_progress', /has a service in progress|has an appointment in progress/i],
]

/** Kind of booking-rule error (see BOOKING_RULE_PATTERNS), or null. */
export function classifyBookingError(error) {
  const message = typeof error === 'string' ? error : error?.message || ''
  return BOOKING_RULE_PATTERNS.find(([, re]) => re.test(message))?.[0] ?? null
}

export function toUserMessage(error, fallback = 'Something went wrong. Please try again.') {
  if (!error) return null
  const message = typeof error === 'string' ? error : error.message || ''

  // Written for users by this app (see src/lib/schemaSupport.js).
  if (error.code === 'TIKA_FEATURE_UNAVAILABLE') return message

  for (const [name, text] of Object.entries(CONSTRAINT_MESSAGES)) {
    if (message.includes(name)) return text
  }
  if (/Failed to fetch|NetworkError|Load failed/i.test(message)) {
    return 'Network error. Please check your connection and try again.'
  }

  switch (error.code) {
    case '42501':
      return "You don't have permission to do that."
    case '23503':
      return 'This record is linked to existing bookings and cannot be deleted.'
    case '23505':
      return 'A record with that value already exists.'
    case '23514':
    case '22P02':
      if (TECHNICAL_RE.test(message)) return 'Some of the information is not valid. Please review it and try again.'
      break
    default:
      break
  }

  return message && !TECHNICAL_RE.test(message) ? message : fallback
}
