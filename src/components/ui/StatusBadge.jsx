import Icon from './Icon.jsx'
import { STATUS_META } from '../../data/bookingStatus.js'

export default function StatusBadge({ status }) {
  const meta = STATUS_META[status] ?? STATUS_META.pending
  return (
    <span className={`font-label-bold text-label-bold px-sm py-xs rounded-full inline-flex items-center gap-xs whitespace-nowrap ${meta.className}`}>
      <Icon name={meta.icon} className="text-[14px]" />
      {meta.label}
    </span>
  )
}
