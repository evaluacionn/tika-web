import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import AccountLayout from '../../components/layout/AccountLayout.jsx'
import Button from '../../components/ui/Button.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Alert from '../../components/ui/Alert.jsx'
import FormField from '../../components/ui/FormField.jsx'
import LoadingState from '../../components/ui/LoadingState.jsx'
import StatusBadge from '../../components/ui/StatusBadge.jsx'
import StatusHistory from '../../components/booking/StatusHistory.jsx'
import RescheduleForm from '../../components/booking/RescheduleForm.jsx'
import PriceAdjustments from '../../components/booking/PriceAdjustments.jsx'
import { useAuth } from '../../context/AuthContext.jsx'
import { cancelBooking, getMyBooking, getStatusHistory, updateBookingAddress } from '../../lib/api/bookings.js'
import { toUserMessage } from '../../lib/errors.js'
import { formatAddress, formatDateLong, formatPrice, formatTime } from '../../lib/format.js'
import { canCustomerChange } from '../../data/bookingStatus.js'
import { bookedDurationMinutes, formatDuration } from '../../data/bookingRules.js'
import { sizeLabel } from '../../data/petOptions.js'
import { validateAddressFields, isValid, FIELD_LIMITS } from '../../utils/validation.js'

export default function BookingDetail() {
  const { bookingId } = useParams()
  const { user } = useAuth()
  const [booking, setBooking] = useState(null)
  const [history, setHistory] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [message, setMessage] = useState(null)
  const [panel, setPanel] = useState(null) // 'reschedule' | 'address' | 'cancel'

  const load = useCallback(async () => {
    setError(null)
    try {
      const data = await getMyBooking(user.id, bookingId)
      setBooking(data)
      if (data) setHistory(await getStatusHistory(bookingId))
      else setError('We could not find this booking.')
    } catch (err) {
      setError(toUserMessage(err, 'We could not load this booking.'))
    } finally {
      setLoading(false)
    }
  }, [user.id, bookingId])

  useEffect(() => {
    load()
  }, [load])

  const done = async (text) => {
    setPanel(null)
    setMessage(text)
    await load()
  }

  if (loading) {
    return (
      <AccountLayout>
        <LoadingState label="Loading booking…" />
      </AccountLayout>
    )
  }

  if (!booking) {
    return (
      <AccountLayout>
        <Alert tone="error">{error}</Alert>
        <Link to="/account/bookings" className="inline-block mt-md font-label-bold text-label-bold text-secondary hover:underline">
          &larr; Back to My Bookings
        </Link>
      </AccountLayout>
    )
  }

  const editable = canCustomerChange(booking)

  return (
    <AccountLayout>
      <Link to="/account/bookings" className="inline-flex items-center gap-xs mb-md font-label-bold text-label-bold text-secondary hover:underline">
        <Icon name="arrow_back" className="text-[18px]" /> Back to My Bookings
      </Link>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-lg">
        <section className="lg:col-span-7 space-y-md">
          <div className="bg-surface-container-lowest rounded-xl shadow-soft p-md">
            <div className="flex flex-wrap justify-between items-start gap-sm mb-md">
              <div>
                <p className="font-label-bold text-label-bold text-primary uppercase tracking-wider">Booking #{booking.booking_code}</p>
                <h2 className="font-headline-md text-headline-md text-on-surface">{booking.service?.name ?? 'Service'}</h2>
              </div>
              <StatusBadge status={booking.status} />
            </div>
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-md">
              <Item icon="calendar_month" label="Date" value={formatDateLong(booking.scheduled_start)} />
              <Item icon="schedule" label="Time" value={`${formatTime(booking.scheduled_start)} – ${formatTime(booking.scheduled_end)} (Virginia) · ${formatDuration(bookedDurationMinutes(booking))}`} />
              <Item
                icon="location_on"
                label="Address"
                value={formatAddress(booking)}
              />
              <Item icon="payments" label="Price" value={`${formatPrice(booking.price)} USD`} />
              <Item
                icon="pets"
                label="Pet"
                value={[booking.pet?.name, booking.pet?.breed, booking.pet?.size && sizeLabel(booking.pet.size)].filter(Boolean).join(' · ') || '—'}
              />
              {booking.status === 'cancelled' && (
                <Item icon="cancel" label="Cancellation" value={booking.cancellation_reason || 'Cancelled'} />
              )}
            </dl>
          </div>

          <PriceAdjustments bookingId={booking.id} price={booking.price} />

          {message && <Alert tone="success">{message}</Alert>}

          {editable ? (
            <div className="bg-surface-container-lowest rounded-xl shadow-soft p-md space-y-md">
              <h3 className="font-headline-sm text-headline-sm text-primary">Manage booking</h3>
              <p className="font-body-sm text-body-sm text-on-surface-variant">
                You can reschedule, update the address or cancel up to 24 hours before the appointment. Rescheduling sends the
                booking back to our team for a new groomer assignment.
              </p>
              <div className="flex flex-wrap gap-sm">
                <Button variant="outline" className="py-3" onClick={() => setPanel(panel === 'reschedule' ? null : 'reschedule')}>
                  <Icon name="event" /> Reschedule
                </Button>
                <Button variant="outline" className="py-3" onClick={() => setPanel(panel === 'address' ? null : 'address')}>
                  <Icon name="edit_location" /> Edit Address
                </Button>
                <Button variant="ghost" className="py-3 text-error hover:text-error" onClick={() => setPanel(panel === 'cancel' ? null : 'cancel')}>
                  <Icon name="cancel" /> Cancel Booking
                </Button>
              </div>

              {panel === 'reschedule' && (
                <RescheduleForm booking={booking} isAdmin={false} onDone={() => done('Your booking was rescheduled.')} onCancel={() => setPanel(null)} />
              )}
              {panel === 'address' && (
                <AddressForm booking={booking} onDone={() => done('The address was updated.')} onCancel={() => setPanel(null)} />
              )}
              {panel === 'cancel' && (
                <CancelForm booking={booking} onDone={() => done('Your booking was cancelled.')} onCancel={() => setPanel(null)} />
              )}
            </div>
          ) : (
            ['pending', 'confirmed'].includes(booking.status) && (
              <Alert tone="info">
                This appointment starts in less than 24 hours, so it can no longer be changed online. Please contact TIKA if you need
                help.
              </Alert>
            )
          )}
        </section>

        <aside className="lg:col-span-5">
          <div className="bg-surface-container-lowest rounded-xl shadow-soft p-md">
            <h3 className="font-headline-sm text-headline-sm text-primary mb-sm">Status history</h3>
            <StatusHistory history={history} />
          </div>
        </aside>
      </div>
    </AccountLayout>
  )
}

function Item({ icon, label, value }) {
  return (
    <div className="flex items-start gap-sm">
      <Icon name={icon} className="text-secondary mt-xs" />
      <div>
        <dt className="font-label-bold text-label-bold text-on-surface-variant uppercase">{label}</dt>
        <dd className="font-body-md text-body-md text-on-surface">{value}</dd>
      </div>
    </div>
  )
}

function AddressForm({ booking, onDone, onCancel }) {
  const [values, setValues] = useState({ address: booking.address_line, apt: booking.address_apt ?? '', zip: booking.zip })
  const [errors, setErrors] = useState({})
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const update = (field) => (e) => setValues((v) => ({ ...v, [field]: e.target.value }))

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (saving) return
    const validationErrors = validateAddressFields(values)
    setErrors(validationErrors)
    if (!isValid(validationErrors)) return
    setSaving(true)
    setError(null)
    try {
      await updateBookingAddress(booking.id, values)
      onDone()
    } catch (err) {
      setError(toUserMessage(err))
      setSaving(false)
    }
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="space-y-md border-t border-surface-variant pt-md">
      {error && <Alert tone="error">{error}</Alert>}
      <FormField label="Full Street Address" name="editAddress" required icon="location_on" maxLength={FIELD_LIMITS.address} value={values.address} onChange={update('address')} error={errors.address} />
      <div className="grid grid-cols-2 gap-gutter">
        <FormField label="Apt / Suite (Optional)" name="editApt" maxLength={FIELD_LIMITS.apt} value={values.apt} onChange={update('apt')} error={errors.apt} />
        <FormField label="ZIP Code" name="editZip" required maxLength={10} value={values.zip} onChange={update('zip')} error={errors.zip} />
      </div>
      <div className="flex gap-sm justify-end">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Close
        </Button>
        <Button type="submit" variant="primary" className="py-3" disabled={saving}>
          {saving ? 'Saving…' : 'Save Address'}
        </Button>
      </div>
    </form>
  )
}

function CancelForm({ booking, onDone, onCancel }) {
  const [reason, setReason] = useState('')
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      await cancelBooking(booking.id, reason.trim())
      onDone()
    } catch (err) {
      setError(toUserMessage(err))
      setSaving(false)
    }
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="space-y-md border-t border-surface-variant pt-md">
      {error && <Alert tone="error">{error}</Alert>}
      <p className="font-body-md text-body-md text-on-surface">
        Cancel booking #{booking.booking_code}? The booking stays in your history as cancelled.
      </p>
      <FormField
        label="Reason (Optional)"
        name="cancelReason"
        type="textarea"
        rows={2}
        maxLength={FIELD_LIMITS.reason}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      <div className="flex gap-sm justify-end">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Keep Booking
        </Button>
        <Button type="submit" variant="primary" className="py-3" disabled={saving}>
          {saving ? 'Cancelling…' : 'Confirm Cancellation'}
        </Button>
      </div>
    </form>
  )
}
