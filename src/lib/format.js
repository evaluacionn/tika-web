/**
 * Display helpers. Every appointment date/time is shown in Virginia time,
 * the same zone the database uses for its scheduling rules.
 */
export const BUSINESS_TIMEZONE = 'America/New_York'

export function formatPrice(value) {
  const n = Number(value)
  return Number.isFinite(n) ? `$${n.toFixed(2)}` : '—'
}

// "$50" for whole amounts, "$52.50" otherwise — used in "Starting at" labels.
export function formatPriceShort(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return '—'
  return Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`
}

export function formatDateLong(timestamp) {
  return new Date(timestamp).toLocaleDateString('en-US', {
    timeZone: BUSINESS_TIMEZONE,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  })
}

export function formatDateShort(timestamp) {
  return new Date(timestamp).toLocaleDateString('en-US', {
    timeZone: BUSINESS_TIMEZONE,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  })
}

// "09:00 AM" — same format as the booking time slots.
export function formatTime(timestamp) {
  return new Date(timestamp).toLocaleTimeString('en-US', {
    timeZone: BUSINESS_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function formatDateTime(timestamp) {
  return `${formatDateShort(timestamp)} · ${formatTime(timestamp)}`
}

// Label for a YYYY-MM-DD picked in the date input, e.g. "Wednesday, September 2".
export function formatIsoDateLabel(isoDate) {
  if (!isoDate) return null
  const [year, month, day] = isoDate.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  return date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
}

// YYYY-MM-DD of an instant, in Virginia.
export function toVirginiaIsoDate(dateOrTimestamp = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: BUSINESS_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(dateOrTimestamp))
}

// Instant at which a Virginia wall-clock time happens (handles DST).
export function virginiaTimeToDate(isoDate, hhmm = '00:00') {
  const [y, m, d] = isoDate.split('-').map(Number)
  const [h, min] = hhmm.split(':').map(Number)
  const guess = Date.UTC(y, m - 1, d, h, min)
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: BUSINESS_TIMEZONE,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
      .formatToParts(new Date(guess))
      .map((p) => [p.type, p.value])
  )
  const asIfUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute)
  return new Date(guess - (asIfUtc - guess))
}

// The booking form has a single street field, and some customers end it
// with the state (", VA", " VA 23219", ", Virginia"). The state and ZIP are
// stored in their own columns, so that suffix is dropped when displaying.
// Display only: the stored address is never modified.
const TRAILING_STATE_RE = /(?:,\s*|\s+)VA\.?(?:\s+\d{5}(?:-\d{4})?)?\s*$|,\s*Virginia(?:\s+\d{5}(?:-\d{4})?)?\s*$/i

// "123 Main St, Richmond, Apt 4B" — street (without a typed state), apt, city.
export function formatStreet({ address_line, address_apt, city } = {}) {
  const raw = (address_line ?? '').trim()
  const street = raw.replace(TRAILING_STATE_RE, '').replace(/[\s,]+$/, '') || raw
  return [street, address_apt?.trim(), city?.trim()].filter(Boolean).join(', ')
}

// "123 Main St, Richmond, Apt 4B, VA 23219" — single-line address.
export function formatAddress(address = {}) {
  const region = [address.state || 'VA', address.zip?.trim()].filter(Boolean).join(' ')
  return [formatStreet(address), region].filter(Boolean).join(', ')
}

// '09:00 AM' -> '09:00:00' (format returned by Postgres `time`).
export function to24h(slot) {
  const match = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec((slot ?? '').trim())
  if (!match) return slot
  let hours = Number(match[1]) % 12
  if (match[3].toUpperCase() === 'PM') hours += 12
  return `${String(hours).padStart(2, '0')}:${match[2]}:00`
}
