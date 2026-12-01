import Icon from './Icon.jsx'
import { TIME_SLOTS } from '../../data/timeSlots.js'

/**
 * Accessible radio group of appointment start times (extracted from the
 * booking Date & Location step so rescheduling reuses the same UI).
 * `availability` maps '09:00 AM' -> boolean; missing entries count as available.
 */
export default function TimeSlotGroup({ id = 'timeSlots', value, onChange, availability = {}, error, checking = false }) {
  const labelId = `${id}-label`
  const errorId = `${id}-error`
  return (
    <div className="space-y-md">
      <h2 className="font-headline-sm text-headline-sm text-on-surface flex items-center gap-sm" id={labelId}>
        Available Times
        {checking && <Icon name="progress_activity" className="text-[18px] text-primary animate-spin" />}
      </h2>
      <div
        role="radiogroup"
        aria-labelledby={labelId}
        aria-required="true"
        aria-busy={checking || undefined}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={error ? errorId : undefined}
        className="grid grid-cols-2 gap-sm"
      >
        {TIME_SLOTS.map((slot) => {
          const available = availability[slot.value] !== false
          const selected = value === slot.value
          return (
            <button
              type="button"
              role="radio"
              aria-checked={selected}
              aria-disabled={!available || undefined}
              key={slot.value}
              disabled={!available}
              onClick={() => onChange(slot.value)}
              className={`py-3 px-4 rounded-lg font-body-md text-body-md flex items-center justify-center gap-2 transition-colors ${
                !available
                  ? 'border border-outline-variant/30 bg-surface-container-lowest text-on-surface-variant opacity-50 cursor-not-allowed line-through'
                  : selected
                  ? 'border-2 border-primary bg-primary-container text-on-primary-container font-bold'
                  : 'border border-outline-variant/30 bg-surface-container-lowest text-on-surface hover:border-primary'
              }`}
            >
              <Icon name={slot.icon} className="text-[20px]" />
              {slot.value}
              {!available && <span className="sr-only"> (unavailable)</span>}
            </button>
          )
        })}
      </div>
      {error && (
        <p id={errorId} role="alert" className="font-body-sm text-body-sm text-error">
          {error}
        </p>
      )}
    </div>
  )
}
