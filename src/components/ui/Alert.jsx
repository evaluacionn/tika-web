import Icon from './Icon.jsx'

const TONES = {
  error: { icon: 'error', className: 'bg-error-container/60 border-error-container text-on-error-container' },
  success: { icon: 'check_circle', className: 'bg-primary-fixed/60 border-primary-fixed text-on-primary-fixed-variant' },
  info: { icon: 'info', className: 'bg-surface-container border-surface-variant text-on-surface-variant' },
}

/** Inline message box for form errors, confirmations and notices. */
export default function Alert({ tone = 'info', children, action, className = '' }) {
  const meta = TONES[tone]
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`border rounded-lg p-sm flex items-start gap-sm font-body-sm text-body-sm ${meta.className} ${className}`.trim()}
    >
      <Icon name={meta.icon} className="text-[20px] mt-[1px]" />
      <div className="flex-1">{children}</div>
      {action}
    </div>
  )
}
