import { useEffect, useState } from 'react'
import Icon from '../ui/Icon.jsx'
import Alert from '../ui/Alert.jsx'
import { getStaffNotes, updateStaffNotes } from '../../lib/api/bookings.js'
import { classifyBookingError, toUserMessage } from '../../lib/errors.js'
import { formatDateTime } from '../../lib/format.js'
import { FIELD_LIMITS } from '../../utils/validation.js'

/**
 * Internal notes (booking_staff_notes). Only the assigned groomer and admins
 * can read or write them — customers never see this table.
 */
export default function StaffNotes({ bookingId }) {
  const [notes, setNotes] = useState('')
  const [savedAt, setSavedAt] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [message, setMessage] = useState(null)
  // The visit left the groomer's schedule (e.g. completed more than 7 days
  // ago, cancelled or reassigned) while this panel was open.
  const [locked, setLocked] = useState(false)

  useEffect(() => {
    let active = true
    setLoading(true)
    setError(null)
    setMessage(null)
    setLocked(false)
    getStaffNotes(bookingId)
      .then((row) => {
        if (!active) return
        setNotes(row?.notes ?? '')
        setSavedAt(row?.updated_at ?? null)
      })
      .catch((err) => active && setError(toUserMessage(err)))
      .finally(() => active && setLoading(false))
    return () => {
      active = false
    }
  }, [bookingId])

  const handleSave = async () => {
    if (saving) return
    setSaving(true)
    setError(null)
    setMessage(null)
    try {
      const row = await updateStaffNotes(bookingId, notes)
      setSavedAt(row?.updated_at ?? null)
      setMessage(row ? 'Notes saved.' : 'Notes cleared.')
    } catch (err) {
      if (classifyBookingError(err) === 'not_found') {
        setLocked(true)
        setError("This visit is no longer in your schedule, so its notes can't be changed.")
      } else {
        setError(toUserMessage(err))
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="bg-surface p-sm rounded-lg border border-surface-variant space-y-sm">
      <div className="flex items-center justify-between gap-sm">
        <label htmlFor={`staffNotes-${bookingId}`} className="font-label-bold text-label-bold text-primary flex items-center gap-xs">
          <Icon name="sticky_note_2" className="text-[18px]" /> INTERNAL NOTES
        </label>
        <span className="font-body-sm text-body-sm text-on-surface-variant">Not visible to customers</span>
      </div>
      {error && <Alert tone="error">{error}</Alert>}
      {message && <Alert tone="success">{message}</Alert>}
      <textarea
        id={`staffNotes-${bookingId}`}
        rows={3}
        maxLength={FIELD_LIMITS.petNotes}
        disabled={loading}
        readOnly={locked}
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        placeholder={loading ? 'Loading…' : 'Products used, behavior, follow-ups…'}
        className="w-full bg-surface-container-low border border-outline-variant rounded-lg px-sm py-3 text-on-surface focus:ring-1 focus:border-primary focus:ring-primary outline-none resize-none font-body-sm text-body-sm"
      />
      <div className="flex items-center justify-between gap-sm">
        <span className="font-body-sm text-body-sm text-on-surface-variant">{savedAt ? `Updated ${formatDateTime(savedAt)}` : ''}</span>
        <button
          type="button"
          onClick={handleSave}
          disabled={saving || loading || locked}
          className="bg-surface-container-high text-primary font-body-sm text-body-sm px-md py-xs rounded-lg hover:bg-surface-variant transition-colors disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save Notes'}
        </button>
      </div>
    </div>
  )
}
