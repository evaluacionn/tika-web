// Role / activation changes made through admin_update_user_access().
export const ROLE_OPTIONS = [
  { value: 'customer', label: 'Customer' },
  { value: 'staff', label: 'Staff' },
  { value: 'admin', label: 'Admin' },
]

/**
 * Confirmation text for an access change. The consequences listed are the
 * ones admin_update_user_access() applies; the booking-rules ones are only
 * mentioned when the database enforces them.
 */
export function accessChangeQuestion(profile, role, isActive, { enforced }) {
  const name = profile.full_name || profile.email
  const deactivating = profile.is_active && !isActive
  const leavesStaff = profile.role === 'staff' && (!isActive || role !== 'staff')
  // An active groomer stops counting towards capacity.
  const removesGroomer = leavesStaff && profile.is_active
  const parts = []

  if (isActive !== profile.is_active) {
    parts.push(`${isActive ? 'Activate' : 'Deactivate'} ${name}?`)
    if (deactivating) parts.push('They will immediately lose access to their data.')
  } else {
    const label = ROLE_OPTIONS.find((r) => r.value === role)?.label
    parts.push(`Change ${name}'s role to ${label}?`)
  }
  if (deactivating && enforced) {
    parts.push('Their own upcoming pending and confirmed bookings will be cancelled. This is not possible while they have a service in progress.')
  }
  if (leavesStaff) {
    parts.push('Their upcoming visits will go back to pending for another groomer.')
    if (enforced && removesGroomer) {
      parts.push('This is refused if the remaining groomers cannot cover every upcoming booking.')
    }
  }
  return parts.join(' ')
}
