import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { fetchActiveServices } from '../lib/api/catalog.js'
import { toUserMessage } from '../lib/errors.js'

/**
 * Active service catalog loaded from public.services — the single source of
 * truth for names, prices and durations (replaces src/data/services.js).
 */
const ServicesContext = createContext(null)

export function ServicesProvider({ children }) {
  const [services, setServices] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setServices(await fetchActiveServices())
    } catch (err) {
      setError(toUserMessage(err, 'We could not load our services right now.'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const value = useMemo(
    () => ({
      services,
      loading,
      error,
      reload: load,
      getBySlug: (slug) => services.find((s) => s.id === slug) ?? null,
    }),
    [services, loading, error, load]
  )

  return <ServicesContext.Provider value={value}>{children}</ServicesContext.Provider>
}

export function useServices() {
  const ctx = useContext(ServicesContext)
  if (!ctx) throw new Error('useServices must be used within a ServicesProvider')
  return ctx
}
