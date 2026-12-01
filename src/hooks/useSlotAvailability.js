import { useEffect, useState } from 'react'
import { getSlotAvailability } from '../lib/api/bookings.js'
import { TIME_SLOTS } from '../data/timeSlots.js'

/**
 * Availability of the standard time slots for a service on a date, from
 * the get_slot_availability() RPC. Advisory only — the database checks
 * capacity again when the booking is created or rescheduled.
 */
export function useSlotAvailability(serviceSlug, isoDate) {
  const [availability, setAvailability] = useState({})
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    setAvailability({})
    setError(null)
    if (!serviceSlug || !isoDate) return undefined

    let active = true
    setChecking(true)
    getSlotAvailability(
      serviceSlug,
      isoDate,
      TIME_SLOTS.map((s) => s.value)
    )
      .then((result) => active && setAvailability(result))
      .catch(() => active && setError("We couldn't check availability right now."))
      .finally(() => active && setChecking(false))

    return () => {
      active = false
    }
  }, [serviceSlug, isoDate])

  return { availability, checking, error }
}
