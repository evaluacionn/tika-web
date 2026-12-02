import { useEffect, useState } from 'react'
import Icon from '../ui/Icon.jsx'
import { getMyPriceAdjustments } from '../../lib/api/bookings.js'
import { formatDateTime, formatPrice } from '../../lib/format.js'

/**
 * Price changes of the customer's own booking, from get_my_price_adjustments():
 * amounts, date and the message TIKA wrote for the customer. The internal
 * reason and the admin who made the change are never sent to the browser.
 * Renders nothing if there are no changes, if the database does not offer
 * this yet, or if the list cannot be loaded (the booking itself still shows
 * the current price).
 */
export default function PriceAdjustments({ bookingId, price }) {
  const [rows, setRows] = useState(null)

  useEffect(() => {
    let active = true
    setRows(null)
    getMyPriceAdjustments(bookingId)
      .then((data) => active && setRows(data))
      .catch(() => active && setRows(null))
    return () => {
      active = false
    }
    // `price` reloads the list after a change made while the page is open.
  }, [bookingId, price])

  if (!rows?.length) return null

  return (
    <div className="bg-surface-container-lowest rounded-xl shadow-soft p-md">
      <h3 className="font-headline-sm text-headline-sm text-primary mb-sm flex items-center gap-xs">
        <Icon name="payments" /> Price changes
      </h3>
      <ul className="space-y-sm">
        {rows.map((a, i) => (
          <li key={`${a.adjusted_at}-${i}`} className="border-t border-surface-variant pt-sm first:border-t-0 first:pt-0">
            <p className="font-body-md text-body-md text-on-surface">
              {formatPrice(a.old_price)} → {formatPrice(a.new_price)} USD
            </p>
            <p className="font-body-sm text-body-sm text-on-surface-variant">
              {a.customer_note || 'The price of this booking was adjusted by TIKA.'}
            </p>
            <p className="font-body-sm text-body-sm text-on-surface-variant">{formatDateTime(a.adjusted_at)} (Virginia time)</p>
          </li>
        ))}
      </ul>
    </div>
  )
}
