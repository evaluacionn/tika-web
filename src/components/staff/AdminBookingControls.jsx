import { useEffect, useState } from 'react'
import Icon from '../ui/Icon.jsx'
import Alert from '../ui/Alert.jsx'
import { adjustBookingPrice, assignBooking, cancelBooking, listPriceAdjustments } from '../../lib/api/bookings.js'
import { toUserMessage } from '../../lib/errors.js'
import { formatDateTime, formatPrice } from '../../lib/format.js'
import { FIELD_LIMITS } from '../../utils/validation.js'

const inputClasses =
  'w-full bg-surface-container-low border border-outline-variant rounded-lg px-sm py-2 text-on-surface focus:ring-1 focus:border-primary focus:ring-primary outline-none font-body-sm text-body-sm'
const actionClasses =
  'bg-surface-container-high text-primary font-body-sm text-body-sm px-md py-xs rounded-lg hover:bg-surface-variant transition-colors disabled:opacity-50 whitespace-nowrap'

/**
 * Admin-only operations on a booking, each backed by a database RPC that
 * re-checks the admin role: assignment, logical cancellation and audited
 * price adjustment.
 */
export default function AdminBookingControls({ booking, staff, onChanged }) {
  const [staffId, setStaffId] = useState(booking.assigned_staff_id ?? '')
  const [price, setPrice] = useState('')
  const [reason, setReason] = useState('')
  const [cancelReason, setCancelReason] = useState('')
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [adjustments, setAdjustments] = useState([])
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState(null)
  const [message, setMessage] = useState(null)

  useEffect(() => {
    setStaffId(booking.assigned_staff_id ?? '')
    setPrice('')
    setReason('')
    setCancelReason('')
    setConfirmCancel(false)
    setError(null)
    setMessage(null)
    let active = true
    listPriceAdjustments(booking.id)
      .then((rows) => active && setAdjustments(rows))
      .catch(() => active && setAdjustments([]))
    return () => {
      active = false
    }
  }, [booking.id, booking.assigned_staff_id, booking.price])

  const run = async (key, action, successText) => {
    if (busy) return
    setBusy(key)
    setError(null)
    setMessage(null)
    try {
      await action()
      setMessage(successText)
      await onChanged()
    } catch (err) {
      setError(toUserMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const assignable = ['pending', 'confirmed'].includes(booking.status)
  const cancellable = ['pending', 'confirmed', 'on_the_way'].includes(booking.status)

  return (
    <div className="col-span-2 mt-sm space-y-sm">
      <h3 className="font-headline-sm text-headline-sm text-primary border-b border-surface-variant pb-xs flex items-center gap-xs">
        <Icon name="admin_panel_settings" /> Admin
      </h3>
      {error && <Alert tone="error">{error}</Alert>}
      {message && <Alert tone="success">{message}</Alert>}

      {/* Assignment */}
      <div className="bg-surface p-sm rounded-lg border border-surface-variant space-y-xs">
        <label htmlFor={`assign-${booking.id}`} className="font-label-bold text-label-bold text-on-surface-variant">
          GROOMER
        </label>
        <div className="flex gap-xs">
          <select
            id={`assign-${booking.id}`}
            value={staffId}
            disabled={!assignable}
            onChange={(e) => setStaffId(e.target.value)}
            className={inputClasses}
          >
            <option value="">Unassigned</option>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.full_name || s.email}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={actionClasses}
            disabled={!assignable || busy || staffId === (booking.assigned_staff_id ?? '')}
            onClick={() =>
              run('assign', () => assignBooking(booking.id, staffId), staffId ? 'Groomer assigned. Booking confirmed.' : 'Groomer removed. Booking is pending.')
            }
          >
            {busy === 'assign' ? 'Saving…' : 'Save'}
          </button>
        </div>
        {!assignable && <p className="font-body-sm text-body-sm text-on-surface-variant">Only pending or confirmed bookings can be reassigned.</p>}
      </div>

      {/* Price adjustment */}
      {booking.status !== 'cancelled' && (
        <div className="bg-surface p-sm rounded-lg border border-surface-variant space-y-xs">
          <p className="font-label-bold text-label-bold text-on-surface-variant">ADJUST PRICE (current {formatPrice(booking.price)})</p>
          <div className="grid grid-cols-3 gap-xs">
            <input
              aria-label="New price in USD"
              type="number"
              min={0}
              max={10000}
              step={0.01}
              placeholder="New price"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              className={`${inputClasses} col-span-1`}
            />
            <input
              aria-label="Reason for the price change"
              placeholder="Reason (required)"
              maxLength={FIELD_LIMITS.reason}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className={`${inputClasses} col-span-2`}
            />
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              className={actionClasses}
              disabled={busy || price === '' || reason.trim().length < 5}
              onClick={() => run('price', () => adjustBookingPrice(booking.id, Number(price), reason.trim()), 'Price updated and recorded.')}
            >
              {busy === 'price' ? 'Saving…' : 'Apply Adjustment'}
            </button>
          </div>
          {adjustments.length > 0 && (
            <ul className="space-y-xs pt-xs border-t border-surface-variant">
              {adjustments.map((a) => (
                <li key={a.id} className="font-body-sm text-body-sm text-on-surface-variant">
                  {formatPrice(a.old_price)} → {formatPrice(a.new_price)} · {a.reason}
                  <span className="block text-[12px]">
                    {formatDateTime(a.adjusted_at)}
                    {a.adjuster?.full_name ? ` · ${a.adjuster.full_name}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Logical cancellation */}
      {cancellable && (
        <div className="bg-surface p-sm rounded-lg border border-surface-variant space-y-xs">
          {confirmCancel ? (
            <>
              <input
                aria-label="Cancellation reason"
                placeholder="Reason (optional)"
                maxLength={FIELD_LIMITS.reason}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                className={inputClasses}
              />
              <div className="flex justify-end gap-xs">
                <button type="button" className={actionClasses} onClick={() => setConfirmCancel(false)}>
                  Keep
                </button>
                <button
                  type="button"
                  className={`${actionClasses} text-error`}
                  disabled={busy}
                  onClick={() => run('cancel', () => cancelBooking(booking.id, cancelReason.trim()), 'Booking cancelled.')}
                >
                  {busy === 'cancel' ? 'Cancelling…' : 'Confirm Cancellation'}
                </button>
              </div>
            </>
          ) : (
            <button type="button" className={`${actionClasses} text-error w-full`} onClick={() => setConfirmCancel(true)}>
              Cancel Booking
            </button>
          )}
        </div>
      )}
    </div>
  )
}
