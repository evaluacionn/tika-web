/**
 * Small dependency-free frontend validation helpers for the booking forms.
 * Each validate* function returns an { fieldName: 'error message' } object —
 * empty object means the step is valid.
 *
 * These rules mirror the CHECK constraints in
 * supabase/migrations/20261125000000_initial_schema.sql. The database
 * enforces them again; validating here only gives faster feedback.
 */
import { toVirginiaIsoDate } from '../lib/format.js'
import { ADJUSTMENT_REASON_LIMITS, CUSTOMER_NOTE_LIMITS, isSlotOnOrAfter, minBookableIsoDate } from '../data/bookingRules.js'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// Only digits plus common formatting characters are allowed at all
// (this alone rejects letters, e.g. "abc"). Plain ASCII spaces only: the
// database CHECK (profiles.phone) also accepts other whitespace, but the
// exact set differs between JavaScript and PostgreSQL, so the stricter
// common subset guarantees that anything accepted here is accepted there.
const PHONE_ALLOWED_CHARS_RE = /^[0-9 ()+.-]+$/
// Reasonable US/Virginia prototype rule: a 10-digit US number, optionally
// prefixed with the "+1" / "1" country code.
export const PHONE_MAX_LENGTH = 20

// Maximum lengths of the matching database columns.
export const FIELD_LIMITS = {
  petName: 60,
  petBreed: 80,
  petNotes: 1000,
  customerName: 100,
  address: 200,
  apt: 40,
  reason: 500,
}

export const PASSWORD_MIN_LENGTH = 8

// True if `value` has at most `decimals` decimal places (float-safe).
function hasMaxDecimals(value, decimals) {
  const scaled = value * 10 ** decimals
  return Math.abs(scaled - Math.round(scaled)) < 1e-6
}

// Same rule as the profiles.phone CHECK: at most 20 characters, allowed
// characters only, and 10 digits optionally preceded by the "1" country code.
// The value is trimmed here and again before saving (updateMyProfile).
export function isValidUSPhone(rawPhone) {
  const phone = (rawPhone ?? '').trim()
  if (!phone || phone.length > PHONE_MAX_LENGTH) return false
  if (!PHONE_ALLOWED_CHARS_RE.test(phone)) return false

  return /^1?[0-9]{10}$/.test(phone.replace(/[^0-9]/g, ''))
}

export const isValidEmail = (email) => EMAIL_RE.test((email ?? '').trim())

/**
 * Dynamic min/max bounds for the booking date picker: no dates before
 * today, and no more than `windowDays` days in the future. "Today" is the
 * Virginia calendar date, the same one the database uses.
 * With `earliestMs` (minimum notice), the first date is the Virginia date of
 * that instant; the individual times of that date are checked separately.
 */
export function getBookingDateBounds(referenceDate = new Date(), windowDays = 90, { earliestMs } = {}) {
  const today = toVirginiaIsoDate(referenceDate)
  const [year, month, day] = today.split('-').map(Number)
  const maxDate = new Date(Date.UTC(year, month - 1, day + windowDays))
  const max = maxDate.toISOString().slice(0, 10)
  const earliestDate = earliestMs == null ? today : minBookableIsoDate(earliestMs)
  const min = earliestDate > today ? earliestDate : today

  return { min, max }
}

export function validatePetFields(pet) {
  const errors = {}

  if (!pet.name?.trim()) errors.petName = 'Pet name is required.'
  else if (pet.name.trim().length > FIELD_LIMITS.petName) errors.petName = `Use at most ${FIELD_LIMITS.petName} characters.`

  if (!pet.size) errors.petSize = 'Please select a size.'

  if (pet.breed?.trim().length > FIELD_LIMITS.petBreed) errors.petBreed = `Use at most ${FIELD_LIMITS.petBreed} characters.`

  if (pet.age !== '' && pet.age != null) {
    const age = Number(pet.age)
    if (!Number.isFinite(age) || age < 0 || age > 30 || !hasMaxDecimals(age, 1)) {
      errors.petAge = 'Enter an age between 0 and 30 (one decimal at most).'
    }
  }

  if (pet.notes?.trim().length > FIELD_LIMITS.petNotes) errors.petNotes = `Use at most ${FIELD_LIMITS.petNotes} characters.`

  return errors
}

export function validateCustomerFields(customer) {
  const errors = {}

  if (!customer.name?.trim()) errors.customerName = 'Full name is required.'
  else if (customer.name.trim().length > FIELD_LIMITS.customerName) {
    errors.customerName = `Use at most ${FIELD_LIMITS.customerName} characters.`
  }

  if (!customer.phone?.trim()) {
    errors.customerPhone = 'Phone number is required.'
  } else if (!isValidUSPhone(customer.phone)) {
    errors.customerPhone = 'Enter a valid 10-digit US phone number, e.g. (555) 123-4567.'
  }

  if (!customer.email?.trim()) {
    errors.customerEmail = 'Email is required.'
  } else if (!isValidEmail(customer.email)) {
    errors.customerEmail = 'Enter a valid email address.'
  }

  return errors
}

export function validatePetCustomerForm({ pet, customer }) {
  return { ...validatePetFields(pet), ...validateCustomerFields(customer) }
}

export function validateAddressFields(location) {
  const errors = {}

  if (!location.address?.trim()) errors.address = 'Street address is required.'
  else if (location.address.trim().length > FIELD_LIMITS.address) errors.address = `Use at most ${FIELD_LIMITS.address} characters.`

  if (location.apt?.trim().length > FIELD_LIMITS.apt) errors.apt = `Use at most ${FIELD_LIMITS.apt} characters.`

  if (!location.zip?.trim()) {
    errors.zip = 'ZIP code is required.'
  } else if (!/^\d{5}(-\d{4})?$/.test(location.zip.trim())) {
    errors.zip = 'Enter a valid ZIP code.'
  }

  return errors
}

export const NEW_BOOKING_TOO_SOON = 'Appointments need at least 24 hours’ notice. Please choose a later time.'
export const RESCHEDULE_TOO_SOON = 'Appointments can only be moved to a time more than 24 hours away.'

/**
 * Date + time of an appointment. `earliestMs` (optional) is the first
 * instant that may be booked, e.g. now + 24 h for customers; each time slot
 * is compared with it in Virginia time, like the database does.
 */
export function validateScheduleFields(schedule, { earliestMs, tooSoonMessage = NEW_BOOKING_TOO_SOON, now = new Date() } = {}) {
  const errors = {}

  if (!schedule.isoDate) {
    errors.date = 'Please select a date.'
  } else {
    const { min, max } = getBookingDateBounds(now, 90, { earliestMs })
    if (schedule.isoDate < min) {
      errors.date = earliestMs == null ? 'Please choose a date that is today or later.' : tooSoonMessage
    } else if (schedule.isoDate > max) {
      errors.date = 'Please choose a date within the next 90 days.'
    }
  }

  if (!schedule.time) errors.time = 'Please select a time slot.'
  else if (earliestMs != null && !errors.date && schedule.isoDate && !isSlotOnOrAfter(schedule.isoDate, schedule.time, earliestMs)) {
    errors.time = tooSoonMessage
  }

  return errors
}

export function validateDateLocationForm({ location, schedule }, scheduleOptions) {
  return { ...validateAddressFields(location), ...validateScheduleFields(schedule, scheduleOptions) }
}

/** Optional message for the customer on a price change (5–300 characters). */
export function validateCustomerNote(note) {
  const value = (note ?? '').trim()
  if (!value) return null
  if (value.length < CUSTOMER_NOTE_LIMITS.min || value.length > CUSTOMER_NOTE_LIMITS.max) {
    return `Use between ${CUSTOMER_NOTE_LIMITS.min} and ${CUSTOMER_NOTE_LIMITS.max} characters, or leave it empty.`
  }
  return null
}

/** Admin price adjustment: price, internal reason and optional customer message. */
export function validatePriceAdjustment({ price, reason, customerNote }) {
  const errors = {}
  const value = Number(price)
  if (price === '' || price == null || !Number.isFinite(value) || value < 0 || value > 10000 || !hasMaxDecimals(value, 2)) {
    errors.price = 'Enter a price between 0 and 10000 (two decimals at most).'
  }
  const reasonLength = (reason ?? '').trim().length
  if (reasonLength < ADJUSTMENT_REASON_LIMITS.min || reasonLength > ADJUSTMENT_REASON_LIMITS.max) {
    errors.reason = `The internal reason needs ${ADJUSTMENT_REASON_LIMITS.min}–${ADJUSTMENT_REASON_LIMITS.max} characters.`
  }
  const noteError = validateCustomerNote(customerNote)
  if (noteError) errors.customerNote = noteError
  return errors
}

export function validateSignIn({ email, password }) {
  const errors = {}
  if (!isValidEmail(email)) errors.email = 'Enter a valid email address.'
  if (!password) errors.password = 'Password is required.'
  return errors
}

export function validateNewPassword({ password, confirmPassword }) {
  const errors = {}
  if (!password || password.length < PASSWORD_MIN_LENGTH) {
    errors.password = `Use at least ${PASSWORD_MIN_LENGTH} characters.`
  }
  if (confirmPassword !== password) errors.confirmPassword = 'Passwords do not match.'
  return errors
}

export function validateSignUp({ fullName, email, password, confirmPassword }) {
  const errors = { ...validateNewPassword({ password, confirmPassword }) }
  if (!fullName?.trim()) errors.fullName = 'Full name is required.'
  else if (fullName.trim().length > FIELD_LIMITS.customerName) errors.fullName = `Use at most ${FIELD_LIMITS.customerName} characters.`
  if (!isValidEmail(email)) errors.email = 'Enter a valid email address.'
  return errors
}

// Admin service form — mirrors the CHECK constraints of public.services.
export function validateServiceForm(values) {
  const errors = {}
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(values.slug ?? '')) errors.slug = 'Use lowercase letters, numbers and single hyphens.'
  if (!values.name?.trim() || values.name.trim().length > 80) errors.name = 'Name is required (max 80 characters).'
  if ((values.tagline ?? '').length > 200) errors.tagline = 'Use at most 200 characters.'
  const price = Number(values.price)
  if (!Number.isFinite(price) || price <= 0 || price > 10000 || !hasMaxDecimals(price, 2)) {
    errors.price = 'Enter a price between 0.01 and 10000 (two decimals at most).'
  }
  const minutes = Number(values.durationMinutes)
  if (!Number.isInteger(minutes) || minutes < 15 || minutes > 480) errors.durationMinutes = 'Enter whole minutes between 15 and 480.'
  if ((values.durationLabel ?? '').length > 40) errors.durationLabel = 'Use at most 40 characters.'
  if ((values.durationShort ?? '').length > 20) errors.durationShort = 'Use at most 20 characters.'
  if ((values.badge ?? '').length > 40) errors.badge = 'Use at most 40 characters.'
  const features = (values.features ?? '').split('\n').map((f) => f.trim()).filter(Boolean)
  if (features.length > 12) errors.features = 'Use at most 12 features (one per line).'
  if (!Number.isInteger(Number(values.sortOrder))) errors.sortOrder = 'Enter a whole number.'
  return errors
}

export const isValid = (errors) => Object.keys(errors).length === 0
