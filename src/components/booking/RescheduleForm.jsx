import { useEffect, useState } from 'react'
import FormField from '../ui/FormField.jsx'
import Button from '../ui/Button.jsx'
import Alert from '../ui/Alert.jsx'
import TimeSlotGroup from '../ui/TimeSlotGroup.jsx'
import { useSlotAvailability } from '../../hooks/useSlotAvailability.js'
import { rescheduleBooking } from '../../lib/api/bookings.js'
import { toUserMessage } from '../../lib/errors.js'
import { getBookingDateBounds, validateScheduleFields, isValid } from '../../utils/validation.js'

/**
 * New date + slot for an existing booking, via reschedule_booking(). Used by
 * customers (> 24 h before, enforced by the database) and by admins.
 */
export default function RescheduleForm({ booking, onDone, onCancel }) {
  const { min, max } = getBookingDateBounds()
  const [isoDate, setIsoDate] = useState('')
  const [time, setTime] = useState(null)
  const [errors, setErrors] = useState({})
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const { availability, checking } = useSlotAvailability(booking.service?.slug, isoDate)

  useEffect(() => {
    if (time && availability[time] === false) setTime(null)
  }, [availability, time])

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (saving) return
    const validationErrors = validateScheduleFields({ isoDate, time })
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
