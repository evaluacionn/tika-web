import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useServices } from './ServicesContext.jsx'
import { useAuth } from './AuthContext.jsx'

/**
 * Client-side booking draft shared across the booking flow. It lives in
 * memory and is mirrored to sessionStorage so an accidental refresh
 * mid-flow doesn't lose it. Nothing here is trusted by the server: price,
 * owner, status and booking code are decided by the database.
 */
const STORAGE_KEY = 'tika-booking-draft'
// One-time copy used when the user leaves the flow to sign in / sign up and
// may come back in another tab (e.g. from the confirmation email).
const HANDOFF_KEY = 'tika-booking-handoff'
const HANDOFF_TTL_MS = 24 * 60 * 60 * 1000

const EMPTY_BOOKING = {
  serviceId: null, // service slug, resolved against the live catalog
  pet: { id: null, name: '', breed: '', age: '', size: '', temperament: '', notes: '' },
  customer: { name: '', phone: '', email: '' },
  location: { address: '', apt: '', zip: '' },
  schedule: { date: null, isoDate: null, time: null }, // date: 'Thursday, October 22', time: '01:00 PM'
}

function normalize(parsed) {
  // Drafts saved before the Supabase integration stored the whole service object.
  const serviceId = parsed.serviceId ?? parsed.service?.id ?? null
  return {
    serviceId,
    pet: { ...EMPTY_BOOKING.pet, ...parsed.pet },
    customer: { ...EMPTY_BOOKING.customer, ...parsed.customer },
    location: { ...EMPTY_BOOKING.location, ...parsed.location },
    schedule: { ...EMPTY_BOOKING.schedule, ...parsed.schedule },
  }
}

function loadInitialState() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (raw) return normalize(JSON.parse(raw))
    const handoff = localStorage.getItem(HANDOFF_KEY)
    localStorage.removeItem(HANDOFF_KEY)
    if (handoff) {
      const { draft, at } = JSON.parse(handoff)
      if (Date.now() - at < HANDOFF_TTL_MS) return normalize(draft)
    }
  } catch {
    /* fall through to an empty draft */
  }
  return EMPTY_BOOKING
}

function clearStoredDrafts() {
  try {
    sessionStorage.removeItem(STORAGE_KEY)
    localStorage.removeItem(HANDOFF_KEY)
  } catch {
    /* noop */
  }
}

const BookingContext = createContext(null)

export function BookingProvider({ children }) {
  const [booking, setBooking] = useState(loadInitialState)
  const { getBySlug, loading: catalogLoading } = useServices()
  const { user, profile } = useAuth()

  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(booking))
    } catch {
      // sessionStorage unavailable (e.g. private mode) — fail silently, state still works in-memory
    }
  }, [booking])

  // Signing out discards the draft and its personal data.
  const previousUserId = useRef(user?.id ?? null)
  useEffect(() => {
    const currentId = user?.id ?? null
    if (previousUserId.current && previousUserId.current !== currentId) {
      setBooking(EMPTY_BOOKING)
      clearStoredDrafts()
    }
    previousUserId.current = currentId
  }, [user?.id])

  // Signed-in customers book with their account email; name and phone are
  // prefilled from the profile when the form is still empty.
  useEffect(() => {
    if (!profile) return
    setBooking((b) => ({
      ...b,
      customer: {
        name: b.customer.name || profile.full_name || '',
        phone: b.customer.phone || profile.phone || '',
        email: profile.email ?? b.customer.email,
      },
    }))
  }, [profile])

  const service = booking.serviceId ? getBySlug(booking.serviceId) : null

  const api = useMemo(
    () => ({
      booking,
      service,
      catalogLoading,
      setService: (svc) => setBooking((b) => ({ ...b, serviceId: svc?.id ?? null })),
      setPet: (pet) => setBooking((b) => ({ ...b, pet: { ...b.pet, ...pet } })),
      replacePet: (pet) => setBooking((b) => ({ ...b, pet: { ...EMPTY_BOOKING.pet, ...pet } })),
      setCustomer: (customer) => setBooking((b) => ({ ...b, customer: { ...b.customer, ...customer } })),
      setLocation: (location) => setBooking((b) => ({ ...b, location: { ...b.location, ...location } })),
      setSchedule: (schedule) => setBooking((b) => ({ ...b, schedule: { ...b.schedule, ...schedule } })),
      saveHandoff: () => {
        try {
          localStorage.setItem(HANDOFF_KEY, JSON.stringify({ draft: booking, at: Date.now() }))
        } catch {
          /* noop */
        }
      },
      resetBooking: () => {
        setBooking(EMPTY_BOOKING)
        clearStoredDrafts()
      },
      // Step-completion guards, used to keep users from skipping ahead via the URL bar
      hasService: Boolean(service),
      hasPetAndCustomer: Boolean(
        booking.pet.name && booking.pet.size && booking.customer.name && booking.customer.phone && booking.customer.email
      ),
      hasSchedule: Boolean(booking.location.address && booking.schedule.isoDate && booking.schedule.time),
    }),
    [booking, service, catalogLoading]
  )

  return <BookingContext.Provider value={api}>{children}</BookingContext.Provider>
}

export function useBooking() {
  const ctx = useContext(BookingContext)
  if (!ctx) throw new Error('useBooking must be used within a BookingProvider')
  return ctx
}
