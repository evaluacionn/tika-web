import { useEffect, useState } from 'react'
import { getRescheduleAvailability, getSlotAvailability } from '../lib/api/bookings.js'
import { toUserMessage } from '../lib/errors.js'
import { TIME_SLOTS } from '../data/timeSlots.js'

const SLOT_VALUES = TIME_SLOTS.map((s) => s.value)
const GENERIC_ERROR = "We couldn't check availability right now."

// Shared loading logic: `load` returns { availability, legacy }.
function useAvailability(load, deps, enabled, mapError) {
  const [result, setResult] = useState({ availability: {}, legacy: false })
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    setResult({ availability: {}, legacy: false })
    setError(null)
    if (!enabled) return undefined

    let active = true
    setChecking(true)
    load()
      .then((value) => active && setResult(value))
      .catch((err) => active && setError(mapError(err)))
      .finally(() => active && setChecking(false))

    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  return { ...result, checking, error }
}

/**
 * Availability of the standard time slots for a NEW booking of a service on
 * a date, from get_slot_availability(). Advisory only — the database checks
 * every rule again when the booking is created.
 */
export function useSlotAvailability(serviceSlug, isoDate) {
  const enabled = Boolean(serviceSlug && isoDate)
  return useAvailability(
    async () => ({ availability: await getSlotAvailability(serviceSlug, isoDate, SLOT_VALUES), legacy: false }),
    [serviceSlug, isoDate],
    enabled,
    () => GENERIC_ERROR
  )
}

/**
 * Availability for RESCHEDULING an existing booking (its booked duration,
 * not counting itself), from get_reschedule_availability(). On a database
 * without that function it falls back to the new-booking availability and
 * reports `legacy: true`. Advisory only, like useSlotAvailability().
 */
export function useRescheduleAvailability(booking, isoDate) {
  const bookingId = booking?.id
  const serviceSlug = booking?.service?.slug
  const enabled = Boolean(bookingId && isoDate)
  return useAvailability(
    () => getRescheduleAvailability(bookingId, isoDate, SLOT_VALUES, { fallbackServiceSlug: serviceSlug }),
    [bookingId, serviceSlug, isoDate],
    enabled,
    // e.g. "This booking can no longer be modified" is worth showing as is
    (err) => toUserMessage(err, GENERIC_ERROR)
  )
}
