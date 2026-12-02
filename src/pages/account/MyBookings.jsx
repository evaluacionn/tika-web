import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import AccountLayout from '../../components/layout/AccountLayout.jsx'
import Button from '../../components/ui/Button.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Alert from '../../components/ui/Alert.jsx'
import LoadingState from '../../components/ui/LoadingState.jsx'
import StatusBadge from '../../components/ui/StatusBadge.jsx'
import { useAuth } from '../../context/AuthContext.jsx'
import { useBookingRules } from '../../hooks/useBookingRules.js'
import { MAX_ACTIVE_BOOKINGS, isActiveBooking } from '../../data/bookingRules.js'
import { listMyBookings } from '../../lib/api/bookings.js'
import { toUserMessage } from '../../lib/errors.js'
import { formatDateShort, formatPrice, formatTime } from '../../lib/format.js'

// Upcoming = still active and not over yet. A visit that is under way stays
// here until it is completed; a pending/confirmed one whose time has passed
// moves to Past (its status badge still shows what happened). It is exactly
// the database's definition of an "active" booking (isActiveBooking), so the
// Upcoming count is also the count used for the booking limit.
const isUpcoming = isActiveBooking

export default function MyBookings() {
  const { user } = useAuth()
  const [bookings, setBookings] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [tab, setTab] = useState('upcoming')
  const { enforced } = useBookingRules()

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setBookings(await listMyBookings(user.id))
    } catch (err) {
      setError(toUserMessage(err, 'We could not load your bookings.'))
    } finally {
      setLoading(false)
    }
  }, [user.id])

  useEffect(() => {
    load()
  }, [load])

  const byStart = (a, b) => new Date(a.scheduled_start) - new Date(b.scheduled_start)
  const now = Date.now()
  const upcoming = bookings.filter((b) => isUpcoming(b, now)).sort(byStart) // soonest first
  const past = bookings.filter((b) => !isUpcoming(b, now)).sort((a, b) => byStart(b, a)) // latest first
  const shown = tab === 'upcoming' ? upcoming : past
  // The limit is only shown when the database enforces it, and only once the
  // list has loaded (a failed load must not look like "0 of 4").
  const showLimit = enforced && !loading && !error
  const limitReached = showLimit && upcoming.length >= MAX_ACTIVE_BOOKINGS

  return (
    <AccountLayout>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-sm mb-md">
        <div role="tablist" aria-label="Booking filter" className="inline-flex bg-surface-container-low rounded-full p-xs">
          {[
            { id: 'upcoming', label: `Upcoming (${upcoming.length})` },
            { id: 'past', label: `Past & Cancelled (${past.length})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`px-md py-xs rounded-full font-body-sm text-body-sm transition-colors ${
                tab === t.id ? 'bg-primary text-on-primary font-semibold' : 'text-on-surface-variant hover:text-primary'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex flex-col items-stretch sm:items-end gap-xs">
          {limitReached ? (
            <Button variant="primary" className="py-3" disabled aria-describedby="activeBookingsLimit">
              <Icon name="add" />
              New Booking
            </Button>
          ) : (
            <Button as={Link} to="/booking/service" variant="primary" className="py-3">
              <Icon name="add" />
              New Booking
            </Button>
          )}
          {showLimit && (
            <p className="font-body-sm text-body-sm text-on-surface-variant sm:text-right">
              {upcoming.length} of {MAX_ACTIVE_BOOKINGS} active bookings
            </p>
          )}
        </div>
      </div>

      {limitReached && (
        <Alert tone="info" className="mb-md">
          <span id="activeBookingsLimit">
            You have {MAX_ACTIVE_BOOKINGS} active bookings, the most you can have at a time. You can book again once one of them
            is completed or cancelled.
          </span>
        </Alert>
      )}

      {loading ? (
        <LoadingState label="Loading your bookings…" />
      ) : error ? (
        <Alert
          tone="error"
          action={
            <button type="button" onClick={load} className="font-label-bold text-label-bold underline">
              Try again
            </button>
          }
        >
          {error}
        </Alert>
      ) : shown.length === 0 ? (
        <div className="bg-surface-container-lowest rounded-xl ambient-shadow p-lg text-center flex flex-col items-center gap-sm">
          <Icon name="event_available" className="text-secondary text-[40px]" />
          <p className="font-body-md text-body-md text-on-surface-variant">
            {tab === 'upcoming' ? "You don't have upcoming appointments." : 'No past or cancelled bookings yet.'}
          </p>
        </div>
      ) : (
        <ul className="grid grid-cols-1 md:grid-cols-2 gap-gutter">
          {shown.map((b) => (
            <li key={b.id}>
              <Link
                to={`/account/bookings/${b.id}`}
                className="block bg-surface-container-lowest rounded-xl shadow-soft p-md border border-transparent hover:border-primary-container transition-colors h-full"
              >
                <div className="flex justify-between items-start gap-sm mb-sm">
                  <div>
                    <p className="font-headline-sm text-headline-sm text-on-surface">{formatDateShort(b.scheduled_start)}</p>
                    <p className="font-body-sm text-body-sm text-on-surface-variant">{formatTime(b.scheduled_start)} · Virginia time</p>
                  </div>
                  <StatusBadge status={b.status} />
                </div>
                <div className="grid grid-cols-2 gap-sm pt-sm border-t border-surface-variant">
                  <div>
                    <p className="font-label-bold text-label-bold text-on-surface-variant mb-xs">SERVICE</p>
                    <p className="font-body-md text-body-md text-on-surface truncate">{b.service?.name ?? '—'}</p>
                  </div>
                  <div>
                    <p className="font-label-bold text-label-bold text-on-surface-variant mb-xs">PET</p>
                    <p className="font-body-md text-body-md text-on-surface truncate">{b.pet?.name ?? '—'}</p>
                  </div>
                  <div>
                    <p className="font-label-bold text-label-bold text-on-surface-variant mb-xs">BOOKING ID</p>
                    <p className="font-body-md text-body-md text-on-surface">#{b.booking_code}</p>
                  </div>
                  <div>
                    <p className="font-label-bold text-label-bold text-on-surface-variant mb-xs">PRICE</p>
                    <p className="font-body-md text-body-md text-on-surface">{formatPrice(b.price)}</p>
                  </div>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </AccountLayout>
  )
}
