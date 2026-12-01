import Icon from './Icon.jsx'

/** Spinner + label. `fullPage` centers it in the viewport. */
export default function LoadingState({ label = 'Loading…', fullPage = false }) {
  return (
    <div
      role="status"
      className={`flex flex-col items-center justify-center gap-sm text-on-surface-variant ${
        fullPage ? 'min-h-screen bg-background' : 'py-xl'
      }`}
    >
      <Icon name="progress_activity" className="text-primary text-[32px] animate-spin" />
      <span className="font-body-sm text-body-sm">{label}</span>
    </div>
  )
}
