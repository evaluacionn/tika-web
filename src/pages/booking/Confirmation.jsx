import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import Icon from '../../components/ui/Icon.jsx'
import Button from '../../components/ui/Button.jsx'
import Alert from '../../components/ui/Alert.jsx'
import LoadingState from '../../components/ui/LoadingState.jsx'
import StatusBadge from '../../components/ui/StatusBadge.jsx'
import { useAuth } from '../../context/AuthContext.jsx'
import { getMyBooking } from '../../lib/api/bookings.js'
import { toUserMessage } from '../../lib/errors.js'
import { formatDateLong, formatPrice, formatTime } from '../../lib/format.js'

/**
 * Shown only after Supabase stored the booking. Everything on this page is
 * read back from the database (RLS: the owner can read their own booking).
 */
export default function Confirmation() {
  const { bookingId } = useParams()
  const { user } = useAuth()
  const [booking, setBooking] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  useEffect(() => {
    let active = true
    getMyBooking(user.id, bookingId)
      .then((data) => {
        if (!active) return
        if (!data) setError('We could not find this booking.')
        setBooking(data)
      })
      .catch((err) => active && setError(toUserMessage(err)))
      .finally(() => active && setLoading(false))
    return () => {
      active = false
    }
  }, [user.id, bookingId])

  if (loading) return <LoadingState label="Loading your booking…" fullPage />

  return (
    <div className="min-h-screen flex flex-col bg-background text-on-background">
      <main className="flex-grow flex items-center justify-center py-xl px-margin-mobile md:px-margin-desktop">
        <div className="max-w-3xl w-full mx-auto relative">
          <div className="bg-surface-container-lowest/95 rounded-xl p-lg md:p-xl relative overflow-hidden z-10 text-center shadow-soft border border-outline-variant/20">
            {error || !booking ? (
              <div className="space-y-md">
                <Alert tone="error">{error}</Alert>
                <Button as={Link} to="/account/bookings" variant="primary">
                  View My Bookings
                </Button>
              </div>
            ) : (
              <>
                <div className="inline-flex items-center justify-center w-20 h-20 bg-primary-container rounded-full mb-md shadow-sm">
                  <Icon name="mark_email_read" filled className="text-on-primary-container" style={{ fontSize: 40 }} />
                </div>

                <h1 className="font-display-lg-mobile md:font-display-lg text-display-lg-mobile md:text-display-lg text-primary mb-sm">
                  Booking Received!
                </h1>
                <p className="font-headline-sm text-headline-sm text-on-surface-variant mb-md">
                  {booking.pet?.name ? `We can't wait to meet ${booking.pet.name}.` : "We can't wait to meet your pet."}
                </p>
                <p className="font-body-md text-body-md text-on-surface-variant mb-lg max-w-xl mx-auto">
                  Our team will review your request and assign a groomer. You can follow its status anytime in My Bookings.
                </p>

                <div className="flex flex-wrap items-center justify-center gap-sm mb-lg">
                  <div className="inline-block bg-surface-container px-md py-sm rounded-full border border-outline-variant">
                    <span className="font-label-bold text-label-bold text-primary uppercase tracking-wider">Booking ID:</span>
                    <span className="font-body-md text-body-md text-on-surface ml-2 font-semibold">#{booking.booking_code}</span>
                  </div>
                  <StatusBadge status={booking.status} />
                </div>

                <div className="bg-surface rounded-lg p-md mb-xl text-left border border-surface-container-high shadow-sm max-w-xl mx-auto">
                  <h2 className="font-headline-sm text-headline-sm text-on-surface mb-md border-b border-surface-container-highest pb-sm">
                    Service Details
                  </h2>
                  <div className="space-y-sm">
                    <Detail icon="spa" label="Service" value={booking.service?.name ?? '—'} />
                    <Detail icon="calendar_month" label="Date" value={formatDateLong(booking.scheduled_start)} />
                    <Detail icon="schedule" label="Time" value={`${formatTime(booking.scheduled_start)} (Virginia time)`} />
                    <Detail
                      icon="location_on"
                      label="Address"
                      value={`${booking.address_line}${booking.address_apt ? `, ${booking.address_apt}` : ''}, VA ${booking.zip}`}
                    />
                    <Detail icon="payments" label="Price" value={`${formatPrice(booking.price)} USD`} />
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row items-center justify-center gap-md">
                  <Button as={Link} to="/" variant="outline">
                    Back to Home
                  </Button>
                  <Button variant="primary" as={Link} to={`/account/bookings/${booking.id}`}>
                    <Icon name="calendar_month" />
                    View My Booking
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  )
}

function Detail({ icon, label, value }) {
  return (
    <div className="flex items-start">
      <Icon name={icon} className="text-secondary mr-sm mt-xs" />
      <div>
        <p className="font-label-bold text-label-bold text-on-surface-variant uppercase">{label}</p>
        <p className="font-body-md text-body-md text-on-surface font-medium">{value}</p>
      </div>
    </div>
  )
}
