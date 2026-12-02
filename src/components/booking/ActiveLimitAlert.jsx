import { Link } from 'react-router-dom'
import Alert from '../ui/Alert.jsx'
import { MAX_ACTIVE_BOOKINGS } from '../../data/bookingRules.js'

/** Shown in every booking step once the customer has reached the active-booking limit. */
export default function ActiveLimitAlert({ className = '' }) {
  return (
    <Alert
      tone="error"
      className={className}
      action={
        <Link to="/account/bookings" className="font-label-bold text-label-bold underline whitespace-nowrap">
          My Bookings
        </Link>
      }
    >
      <span id="activeLimitAlert">
        You already have {MAX_ACTIVE_BOOKINGS} active bookings, the most you can have at a time. You can book again once one of them is
        completed or cancelled.
      </span>
    </Alert>
  )
}
