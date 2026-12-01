// Display metadata for the booking_status enum.
export const STATUS_META = {
  pending: { label: 'Pending', icon: 'hourglass_top', className: 'bg-secondary-fixed text-on-secondary-fixed-variant' },
  confirmed: { label: 'Confirmed', icon: 'check_circle', className: 'bg-primary-container text-on-primary-container' },
  on_the_way: { label: 'On the way', icon: 'local_shipping', className: 'bg-secondary-container text-on-secondary-container' },
  in_progress: { label: 'In Progress', icon: 'sync', className: 'bg-tertiary-container text-on-tertiary-container' },
  completed: { label: 'Completed', icon: 'task_alt', className: 'bg-surface-variant text-on-surface-variant' },
  cancelled: { label: 'Cancelled', icon: 'cancel', className: 'bg-error-container text-on-error-container' },
}

export const STATUS_OPTIONS = Object.entries(STATUS_META).map(([value, meta]) => ({ value, label: meta.label }))

// Next work step offered to the assigned groomer — mirrors
// private.is_valid_status_transition() in the migration.
export const NEXT_STATUS_ACTION = {
  confirmed: { status: 'on_the_way', label: 'Start Trip' },
  on_the_way: { status: 'in_progress', label: 'Start Service' },
  in_progress: { status: 'completed', label: 'Complete Service' },
}

// Mirrors private.work_start_margin() in the migration: a groomer may mark
// "on the way" / "in progress" at most this long before the start time.
export const WORK_START_MARGIN_MS = 3 * 60 * 60 * 1000

/**
 * Earliest instant at which the database accepts the next work step
 * (see public.set_booking_status), or null if there is no next step.
 * The database re-checks it; this only avoids offering a button that
 * would be rejected.
 */
export function nextActionAvailableAt(booking) {
  const start = new Date(booking.scheduled_start).getTime()
  switch (NEXT_STATUS_ACTION[booking.status]?.status) {
    case 'on_the_way':
    case 'in_progress':
      return new Date(start - WORK_START_MARGIN_MS)
    case 'completed':
      return new Date(start)
    default:
      return null
  }
}

// Customers may cancel or change a booking only in these states and more
// than 24 h before it starts (enforced again by RLS and cancel_booking()).
export const CUSTOMER_EDITABLE_STATUSES = ['pending', 'confirmed']
export const CUSTOMER_CHANGE_CUTOFF_MS = 24 * 60 * 60 * 1000

export function canCustomerChange(booking, now = Date.now()) {
  return (
    CUSTOMER_EDITABLE_STATUSES.includes(booking.status) &&
    new Date(booking.scheduled_start).getTime() - now > CUSTOMER_CHANGE_CUTOFF_MS
  )
}
