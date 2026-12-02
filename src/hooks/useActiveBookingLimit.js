import { useEffect, useState } from 'react'
import { useAuth } from '../context/AuthContext.jsx'
import { useBookingRules } from './useBookingRules.js'
import { listMyBookings } from '../lib/api/bookings.js'
import { activeLimitReached, countActiveBookings } from '../data/bookingRules.js'

/**
 * Active bookings of the signed-in user, checked from the first step of the
 * booking flow so a customer at the limit is told before filling anything in.
 * Only when the database enforces the limit; advisory (the database decides
 * on submit). Visitors are checked once they sign in at the review step.
 *
 * count: number | null (null = not known: visitor, not enforced, loading or failed)
 */
export function useActiveBookingLimit() {
  const { user, isAuthenticated } = useAuth()
  const { enforced } = useBookingRules()
  const userId = user?.id ?? null
  const [state, setState] = useState({ key: null, count: null })

  useEffect(() => {
    if (!enforced || !isAuthenticated || !userId) return undefined
    let active = true
    listMyBookings(userId)
      .then((rows) => active && setState({ key: userId, count: countActiveBookings(rows) }))
      .catch(() => {})
    return () => {
      active = false
    }
  }, [enforced, isAuthenticated, userId])

  const count = enforced && isAuthenticated && state.key === userId ? state.count : null
  return { count, reached: activeLimitReached(count) }
}
