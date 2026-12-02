// Booking rules mirrored from migration 20261201120000 (src/data/bookingRules.js).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  CUSTOMER_MIN_LEAD_MS,
  CUSTOMER_NOTE_LIMITS,
  ADJUSTMENT_REASON_LIMITS,
  MAX_ACTIVE_BOOKINGS,
  MAX_PETS,
  STAFF_COMPLETED_VISIBILITY_DAYS,
  STAFF_VISIBLE_STATUSES,
  activeLimitReached,
  applyEarliestStart,
  bookedDurationMinutes,
  countActiveBookings,
  earliestNewBookingStart,
  formatDuration,
  isActiveBooking,
  isSlotOnOrAfter,
  minBookableIsoDate,
  slotStartMs,
} from '../../src/data/bookingRules.js'
import { CUSTOMER_CHANGE_CUTOFF_MS } from '../../src/data/bookingStatus.js'

const HOUR = 3600 * 1000
const MIGRATION = readFileSync(new URL('../../supabase/migrations/20261201120000_booking_rules_hardening.sql', import.meta.url), 'utf8')
const INITIAL = readFileSync(new URL('../../supabase/migrations/20261125000000_initial_schema.sql', import.meta.url), 'utf8')

// Body of a one-line SQL constant function: `create function private.<name>() ... as $$ select <value> $$;`
function sqlConstant(sql, name) {
  const match = new RegExp(`function private\\.${name}\\(\\)[\\s\\S]*?\\$\\$\\s*select\\s+(.+?)\\s*\\$\\$`).exec(sql)
  assert.ok(match, `private.${name}() not found`)
  return match[1]
}

test('constants match the private.* functions of the migrations', () => {
  assert.equal(sqlConstant(MIGRATION, 'customer_min_lead_time'), "interval '24 hours'")
  assert.equal(CUSTOMER_MIN_LEAD_MS, 24 * HOUR)
  assert.equal(sqlConstant(MIGRATION, 'max_active_bookings_per_customer'), String(MAX_ACTIVE_BOOKINGS))
  assert.equal(sqlConstant(MIGRATION, 'max_pets_per_customer'), String(MAX_PETS))
  assert.equal(sqlConstant(MIGRATION, 'staff_completed_visibility'), `interval '${STAFF_COMPLETED_VISIBILITY_DAYS} days'`)
  assert.equal(sqlConstant(INITIAL, 'customer_change_cutoff'), "interval '24 hours'")
  assert.equal(CUSTOMER_CHANGE_CUTOFF_MS, 24 * HOUR)
  // Lengths checked by admin_adjust_booking_price()
  assert.match(MIGRATION, new RegExp(`char_length\\(v_note\\) < ${CUSTOMER_NOTE_LIMITS.min} or char_length\\(v_note\\) > ${CUSTOMER_NOTE_LIMITS.max}`))
  assert.match(MIGRATION, new RegExp(`char_length\\(v_reason\\) < ${ADJUSTMENT_REASON_LIMITS.min} or char_length\\(v_reason\\) > ${ADJUSTMENT_REASON_LIMITS.max}`))
  // The "24 hours" wording of the database messages follows the constant.
  assert.match(MIGRATION, /booked at least 24 hours in advance/)
})

test('active booking = private.active_booking_count() definition', () => {
  const now = Date.parse('2026-12-10T15:00:00Z')
  const b = (status, endOffsetH) => ({ status, scheduled_end: new Date(now + endOffsetH * HOUR).toISOString() })
  const cases = [
    [b('pending', 1), true],
    [b('confirmed', 1), true],
    [b('pending', -1), false], // its time has passed without being started
    [b('confirmed', 0), false], // scheduled_end > now is strict
    [b('on_the_way', -5), true], // under way: always active
    [b('in_progress', -5), true],
    [b('completed', 5), false],
    [b('cancelled', 5), false],
  ]
  for (const [booking, expected] of cases) assert.equal(isActiveBooking(booking, now), expected, JSON.stringify(booking))
  assert.equal(countActiveBookings(cases.map(([x]) => x), now), 4)
})

test('earliest start: customers need 24 h, admins are exempt', () => {
  const now = Date.parse('2026-12-10T15:00:00Z')
  assert.equal(earliestNewBookingStart({ isAdmin: false, now }), now + 24 * HOUR)
  assert.equal(earliestNewBookingStart({ isAdmin: true, now }), now)
})

test('slot instants are Virginia wall-clock times, DST included', () => {
  // EST (UTC-5)
  assert.equal(new Date(slotStartMs('2026-12-10', '09:00 AM')).toISOString(), '2026-12-10T14:00:00.000Z')
  assert.equal(new Date(slotStartMs('2026-12-10', '03:30 PM')).toISOString(), '2026-12-10T20:30:00.000Z')
  // EDT (UTC-4)
  assert.equal(new Date(slotStartMs('2027-07-01', '09:00 AM')).toISOString(), '2027-07-01T13:00:00.000Z')
  // DST start day (Sun 14 Mar 2027) and end day (Sun 7 Nov 2027)
  assert.equal(new Date(slotStartMs('2027-03-14', '09:00 AM')).toISOString(), '2027-03-14T13:00:00.000Z')
  assert.equal(new Date(slotStartMs('2027-03-13', '09:00 AM')).toISOString(), '2027-03-13T14:00:00.000Z')
  assert.equal(new Date(slotStartMs('2027-11-07', '01:00 PM')).toISOString(), '2027-11-07T18:00:00.000Z')
  assert.equal(new Date(slotStartMs('2027-11-06', '01:00 PM')).toISOString(), '2027-11-06T17:00:00.000Z')
})

test('24 h notice filters individual times, not only the date', () => {
  // Now: Thu 10 Dec 2026, 10:00 AM Virginia -> earliest Fri 11 Dec, 10:00 AM.
  const now = Date.parse('2026-12-10T15:00:00Z')
  const earliest = earliestNewBookingStart({ now })
  assert.equal(minBookableIsoDate(earliest), '2026-12-11')
  const slots = ['09:00 AM', '10:30 AM', '01:00 PM', '03:30 PM']
  const server = { '09:00 AM': true, '10:30 AM': true, '01:00 PM': false, '03:30 PM': true }
  assert.deepEqual(applyEarliestStart(server, '2026-12-11', slots, earliest), {
    '09:00 AM': false, // 23 h away
    '10:30 AM': true,
    '01:00 PM': false, // the server's answer is kept
    '03:30 PM': true,
  })
  // Exactly 24 h is allowed (the database compares start >= earliest).
  assert.equal(isSlotOnOrAfter('2026-12-11', '10:30 AM', Date.parse('2026-12-11T15:30:00Z')), true)
  assert.equal(isSlotOnOrAfter('2026-12-11', '10:30 AM', Date.parse('2026-12-11T15:30:00.001Z')), false)
  // No restriction -> unchanged object
  assert.equal(applyEarliestStart(server, '2026-12-11', slots, null), server)
})

test('24 h notice around midnight and across a DST change', () => {
  // 11:30 PM EST on Sat 13 Mar 2027 (04:30Z). The clocks go forward that night, so
  // 24 real hours later is 2027-03-15T04:30Z = 12:30 AM EDT on Mon 15 Mar.
  const now = Date.parse('2027-03-14T04:30:00Z')
  const earliest = earliestNewBookingStart({ now })
  assert.equal(minBookableIsoDate(earliest), '2027-03-15')
  assert.equal(isSlotOnOrAfter('2027-03-14', '03:30 PM', earliest), false)
  assert.equal(isSlotOnOrAfter('2027-03-15', '09:00 AM', earliest), true)
  // 9:30 AM EDT on Sat 6 Nov 2027 -> +24 h = 8:30 AM EST on Sun 7 Nov (clock went back)
  const fall = Date.parse('2027-11-06T13:30:00Z')
  const fallEarliest = earliestNewBookingStart({ now: fall })
  assert.equal(isSlotOnOrAfter('2027-11-07', '09:00 AM', fallEarliest), true)
  assert.equal(isSlotOnOrAfter('2027-11-06', '03:30 PM', fallEarliest), false)
})

test('booked duration and staff-visible statuses', () => {
  assert.equal(bookedDurationMinutes({ scheduled_start: '2026-12-11T14:00:00Z', scheduled_end: '2026-12-11T15:30:00Z' }), 90)
  // Non-breaking space between number and unit: '1 h' never wraps (regression).
  assert.equal(formatDuration(90), '1 h 30 min')
  assert.equal(formatDuration(60), '1 h')
  assert.equal(formatDuration(120), '2 h')
  assert.equal(formatDuration(45), '45 min')
  assert.doesNotMatch(formatDuration(150), /\d h|\d min/, 'no breakable space inside a quantity')
  assert.equal(formatDuration(NaN), '')
  // private.staff_window_allows(): pending and cancelled are never readable by staff.
  assert.deepEqual([...STAFF_VISIBLE_STATUSES].sort(), ['completed', 'confirmed', 'in_progress', 'on_the_way'])
  assert.match(MIGRATION, /p_status in \('confirmed', 'on_the_way', 'in_progress'\)\s+or \(p_status = 'completed'/)
})

test('active booking limit is reached only with a known count of 4 or more', () => {
  assert.equal(activeLimitReached(null), false) // visitor, not enforced, loading or failed
  assert.equal(activeLimitReached(3), false)
  assert.equal(activeLimitReached(MAX_ACTIVE_BOOKINGS), true)
  assert.equal(activeLimitReached(5), true)
})
