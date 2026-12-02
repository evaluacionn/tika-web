import { useEffect, useMemo, useState } from 'react'
import FormField from '../ui/FormField.jsx'
import Button from '../ui/Button.jsx'
import Alert from '../ui/Alert.jsx'
import TimeSlotGroup from '../ui/TimeSlotGroup.jsx'
import { useRescheduleAvailability } from '../../hooks/useSlotAvailability.js'
import { useNow } from '../../hooks/useClock.js'
import { rescheduleBooking } from '../../lib/api/bookings.js'
import { toUserMessage } from '../../lib/errors.js'
import { CUSTOMER_CHANGE_CUTOFF_MS } from '../../data/bookingStatus.js'
import { applyEarliestStart } from '../../data/bookingRules.js'
import { TIME_SLOTS } from '../../data/timeSlots.js'
import { RESCHEDULE_TOO_SOON, getBookingDateBounds, validateScheduleFields, isValid } from '../../utils/validation.js'

const SLOT_VALUES = TIME_SLOTS.map((s) => s.value)

/**
 * New date + slot for an existing booking, via reschedule_booking(). Used by
 * customers (only to a time more than 24 h away — enforced by the database in
 * every schema version) and by admins (no notice needed).
 */
export default function RescheduleForm({ booking, isAdmin = false, onDone, onCancel }) {
  const now = useNow()
  const earliestMs = isAdmin ? now : now + CUSTOMER_CHANGE_CUTOFF_MS
  const { min, max } = getBookingDateBounds(new Date(now), 90, { earliestMs })
  const [isoDate, setIsoDate] = useState('')
  const [time, setTime] = useState(null)
  const [errors, setErrors] = useState({})
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const { availability: serverAvailability, checking, error: availabilityError } = useRescheduleAvailability(booking, isoDate)

  // Times that are too close are disabled even if the page stays open.
  const availability = useMemo(
    () => applyEarliestStart(serverAvailability, isoDate, SLOT_VALUES, earliestMs),
    [serverAvailability, isoDate, earliestMs]
  )
  const noneAvailable = Boolean(isoDate) && !checking && !availabilityError && SLOT_VALUES.every((s) => availability[s] === false)

  useEffect(() => {
    if (time && availability[time] === false) setTime(null)
  }, [availability, time])

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (saving) return
    const validationErrors = validateScheduleFields(
      { isoDate, time },
      { earliestMs: isAdmin ? Date.now() : Date.now() + CUSTOMER_CHANGE_CUTOFF_MS, tooSoonMessage: RESCHEDULE_TOO_SOON }
    )
    setErrors(validationErrors)
    if (!isValid(validationErrors)) return
    setSaving(true)
    setError(null)
    try {
      await rescheduleBooking(booking.id, isoDate, time)
      onDone()
    } catch (err) {
      setError(toUserMessage(err))
      setSaving(false)
    }
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="space-y-md border-t border-surface-variant pt-md">
      {error && <Alert tone="error">{error}</Alert>}
      <FormField
        label="New date"
        name={`rescheduleDate-${booking.id}`}
        type="date"
        required
        min={min}
        max={max}
        hint={
          isAdmin
            ? 'Times are shown in Virginia (Eastern) time.'
            : 'Choose a time more than 24 hours away. Times are shown in Virginia (Eastern) time.'
        }
        value={isoDate}
        onChange={(e) => setIsoDate(e.target.value)}
        error={errors.date}
      />
      <TimeSlotGroup
        id={`rescheduleSlots-${booking.id}`}
        value={time}
        onChange={setTime}
        availability={availability}
        checking={checking}
        error={errors.time}
      />
      {availabilityError && <Alert tone="info">{availabilityError}</Alert>}
      {noneAvailable && <Alert tone="info">No times are available on this date. Please try another day.</Alert>}
      <div className="flex gap-sm justify-end">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Close
        </Button>
        <Button type="submit" variant="primary" className="py-3" disabled={saving}>
          {saving ? 'Saving…' : 'Confirm New Time'}
        </Button>
      </div>
    </form>
  )
}
