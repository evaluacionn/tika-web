import { useEffect, useState } from 'react'
import { useAuth } from '../context/AuthContext.jsx'
import { detectBookingRules } from '../lib/api/capabilities.js'
import { rulesStatusFor } from '../lib/schemaSupport.js'

/**
 * Whether the connected database enforces the booking rules of migration
 * 20261201120000 (24 h notice, booking/pet limits, staff visibility window,
 * customer price messages).
 *
 * status: 'checking' | 'enforced' | 'legacy' | 'unknown'
 * enforced: true only when the database itself enforces the rules, so the
 *           UI never presents a rule the server would not apply.
 */
export function useBookingRules() {
  const { user, loading } = useAuth()
  const key = user?.id ?? 'anon'
  const [state, setState] = useState({ key: null, status: 'checking' })

  useEffect(() => {
    if (loading) return undefined
    let active = true
    detectBookingRules(key).then((status) => active && setState({ key, status }))
    return () => {
      active = false
    }
  }, [key, loading])

  return rulesStatusFor(state, key)
}
