// Form validation, error messages and admin confirmations.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  NEW_BOOKING_TOO_SOON,
  RESCHEDULE_TOO_SOON,
  getBookingDateBounds,
  validateCustomerNote,
  validatePriceAdjustment,
  validateScheduleFields,
} from '../../src/utils/validation.js'
import { classifyBookingError, toUserMessage } from '../../src/lib/errors.js'
import { accessChangeQuestion } from '../../src/data/accessChange.js'

const HOUR = 3600 * 1000

test('date bounds: Virginia today by default, Virginia date of the earliest instant with notice', () => {
  // 11:30 PM Virginia on 10 Dec 2026 = 04:30Z on 11 Dec.
  const late = new Date('2026-12-11T04:30:00Z')
  assert.deepEqual(getBookingDateBounds(late), { min: '2026-12-10', max: '2027-03-10' })
  assert.deepEqual(getBookingDateBounds(late, 90, { earliestMs: late.getTime() + 24 * HOUR }), { min: '2026-12-11', max: '2027-03-10' })
  // Admins (earliest = now): same as today.
  assert.equal(getBookingDateBounds(late, 90, { earliestMs: late.getTime() }).min, '2026-12-10')
})

test('schedule validation checks each time against the notice', () => {
  const now = new Date('2026-12-10T15:00:00Z') // 10:00 AM Virginia
  const earliestMs = now.getTime() + 24 * HOUR
  const opts = { now, earliestMs }
  assert.deepEqual(validateScheduleFields({ isoDate: '2026-12-11', time: '10:30 AM' }, opts), {})
  assert.deepEqual(validateScheduleFields({ isoDate: '2026-12-11', time: '09:00 AM' }, opts), { time: NEW_BOOKING_TOO_SOON })
  assert.deepEqual(validateScheduleFields({ isoDate: '2026-12-10', time: '03:30 PM' }, opts), { date: NEW_BOOKING_TOO_SOON })
  assert.deepEqual(
    validateScheduleFields({ isoDate: '2026-12-11', time: '09:00 AM' }, { ...opts, tooSoonMessage: RESCHEDULE_TOO_SOON }),
    { time: RESCHEDULE_TOO_SOON }
  )
  // Without notice (legacy database or admin) the previous rules apply.
  assert.deepEqual(validateScheduleFields({ isoDate: '2026-12-10', time: '03:30 PM' }, { now }), {})
  assert.equal(validateScheduleFields({ isoDate: '2027-04-01', time: '09:00 AM' }, opts).date, 'Please choose a date within the next 90 days.')
  assert.deepEqual(validateScheduleFields({ isoDate: '', time: null }, opts), { date: 'Please select a date.', time: 'Please select a time slot.' })
})

test('customer message and price adjustment validation mirror admin_adjust_booking_price()', () => {
  assert.equal(validateCustomerNote(''), null)
  assert.equal(validateCustomerNote('   '), null)
  assert.match(validateCustomerNote('abcd'), /between 5 and 300/)
  assert.equal(validateCustomerNote('  abcde  '), null)
  assert.equal(validateCustomerNote('x'.repeat(300)), null)
  assert.match(validateCustomerNote('x'.repeat(301)), /between 5 and 300/)
  assert.deepEqual(validatePriceAdjustment({ price: '95', reason: 'Matted coat', customerNote: '' }), {})
  assert.deepEqual(Object.keys(validatePriceAdjustment({ price: '95.555', reason: 'abc', customerNote: 'hey' })).sort(), [
    'customerNote',
    'price',
    'reason',
  ])
  assert.equal(validatePriceAdjustment({ price: '0', reason: 'Goodwill', customerNote: '' }).price, undefined)
  assert.ok(validatePriceAdjustment({ price: '10000.01', reason: 'Goodwill' }).price)
})

test('database rule messages are classified and passed through', () => {
  const cases = [
    ['Appointments must be booked at least 24 hours in advance', 'lead_time'],
    ['Appointments can only be moved to a time more than 24 hours away', 'reschedule_lead_time'],
    ['You can have up to 4 active bookings at a time', 'active_limit'],
    ['You can register up to 10 pets', 'pet_limit'],
    ['We are not accepting bookings right now. Please try again later.', 'no_capacity'],
    ['This time slot is no longer available', 'slot_taken'],
    ['This booking can no longer be modified', 'not_modifiable'],
    ['Booking not found', 'not_found'],
    [
      'Removing this groomer would leave 2 upcoming time slot(s) with more bookings than available groomers. Reschedule or cancel those bookings first.',
      'groomer_capacity',
    ],
    ['This customer has a service in progress', 'service_in_progress'],
    ['Not authorized', null],
  ]
  for (const [message, kind] of cases) {
    assert.equal(classifyBookingError({ code: '23514', message }), kind, message)
    assert.equal(toUserMessage({ code: '23514', message }), message, `passes through: ${message}`)
  }
})

test('admin confirmations only mention what the database will do', () => {
  const customer = { full_name: 'Customer A', email: 'a@x.invalid', role: 'customer', is_active: true }
  const groomer = { full_name: 'Groomer 1', email: 'g@x.invalid', role: 'staff', is_active: true }
  const inactiveGroomer = { ...groomer, is_active: false }

  const deactivateEnforced = accessChangeQuestion(customer, 'customer', false, { enforced: true })
  assert.match(deactivateEnforced, /^Deactivate Customer A\? They will immediately lose access/)
  assert.match(deactivateEnforced, /upcoming pending and confirmed bookings will be cancelled/)
  assert.doesNotMatch(accessChangeQuestion(customer, 'customer', false, { enforced: false }), /cancelled/)

  const removeGroomer = accessChangeQuestion(groomer, 'staff', false, { enforced: true })
  assert.match(removeGroomer, /go back to pending/)
  assert.match(removeGroomer, /refused if the remaining groomers cannot cover/)
  assert.doesNotMatch(accessChangeQuestion(groomer, 'staff', false, { enforced: false }), /refused/)
  assert.match(accessChangeQuestion(groomer, 'customer', true, { enforced: true }), /^Change Groomer 1's role to Customer\?.*refused/)
  // An inactive groomer does not count towards capacity.
  assert.doesNotMatch(accessChangeQuestion(inactiveGroomer, 'customer', false, { enforced: true }), /refused/)
  assert.equal(accessChangeQuestion({ ...customer, is_active: false }, 'customer', true, { enforced: true }), 'Activate Customer A?')
})
