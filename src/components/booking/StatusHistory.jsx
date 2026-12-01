import StatusBadge from '../ui/StatusBadge.jsx'
import { formatDateTime } from '../../lib/format.js'

/** Timeline of booking_status_history rows (oldest first). */
export default function StatusHistory({ history }) {
  if (!history.length) {
    return <p className="font-body-sm text-body-sm text-on-surface-variant">No status changes recorded yet.</p>
  }
  return (
    <ol className="space-y-sm">
      {history.map((entry) => (
        <li key={entry.id} className="flex items-center justify-between gap-sm">
          <StatusBadge status={entry.to_status} />
          <span className="font-body-sm text-body-sm text-on-surface-variant text-right">{formatDateTime(entry.changed_at)}</span>
        </li>
      ))}
    </ol>
  )
}
