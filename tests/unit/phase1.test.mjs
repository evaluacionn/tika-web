// Phase 1 fixes: address display, Start Trip timing, phone validation, Upcoming filter.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { formatAddress, formatStreet, formatDateTime } from '../../src/lib/format.js'
import { nextActionAvailableAt, WORK_START_MARGIN_MS } from '../../src/data/bookingStatus.js'
import { isValidUSPhone } from '../../src/utils/validation.js'
import { toUserMessage } from '../../src/lib/errors.js'

test('U3 address: no duplicated VA', () => {
  const b = (address_line, extra = {}) => ({ address_line, zip: '23219', state: 'VA', ...extra })
  const cases = [
    ['123 Main St, Richmond, VA', '123 Main St, Richmond, VA 23219'],
    ['123 Main St, Richmond, VA 23219', '123 Main St, Richmond, VA 23219'],
    ['123 Main St, Richmond, va 23220-1234', '123 Main St, Richmond, VA 23219'],
    ['123 Main St, Richmond VA', '123 Main St, Richmond, VA 23219'],
    ['123 Main St, Richmond, Virginia', '123 Main St, Richmond, VA 23219'],
    ['123 Main St, Richmond, VA.', '123 Main St, Richmond, VA 23219'],
    ['123 Main St, Richmond', '123 Main St, Richmond, VA 23219'],
    ['100 Virginia Ave, Richmond', '100 Virginia Ave, Richmond, VA 23219'],
    ['12 Old Virginia Rd', '12 Old Virginia Rd, VA 23219'],
    ['55 Vale St', '55 Vale St, VA 23219'],
    ['VA', 'VA, VA 23219'], // never empties the address
  ]
  for (const [input, expected] of cases) assert.equal(formatAddress(b(input)), expected, input)
  assert.equal(formatAddress(b('1 Main St, VA', { address_apt: 'Apt 4B' })), '1 Main St, Apt 4B, VA 23219')
  assert.equal(formatAddress(b('1 Main St', { city: 'Richmond' })), '1 Main St, Richmond, VA 23219')
  assert.equal(formatAddress({ address_line: '1 Main St, VA', zip: '22030' }), '1 Main St, VA 22030') // review step: no state field
  assert.equal(formatStreet(b('1 Main St, Richmond, VA 23219', { address_apt: ' ' })), '1 Main St, Richmond')
})

test('U4 next action availability mirrors set_booking_status', () => {
  const start = '2026-12-02T14:00:00Z' // 09:00 AM Virginia (EST)
  const at = (status) => nextActionAvailableAt({ status, scheduled_start: start })
  assert.equal(WORK_START_MARGIN_MS, 3 * 3600 * 1000)
  assert.equal(at('confirmed').toISOString(), '2026-12-02T11:00:00.000Z') // Start Trip from 06:00
  assert.equal(at('on_the_way').toISOString(), '2026-12-02T11:00:00.000Z') // Start Service from 06:00
  assert.equal(at('in_progress').toISOString(), '2026-12-02T14:00:00.000Z') // Complete from 09:00
  for (const s of ['pending', 'completed', 'cancelled']) assert.equal(at(s), null)
  assert.equal(formatDateTime(at('confirmed').getTime()), 'Wed, Dec 2 · 06:00 AM')
  // DST: summer appointment 09:00 EDT = 13:00Z -> 06:00 EDT
  const summer = nextActionAvailableAt({ status: 'confirmed', scheduled_start: '2027-07-01T13:00:00Z' })
  assert.equal(formatDateTime(summer.getTime()), 'Thu, Jul 1 · 06:00 AM')
})

// Reference implementation of the profiles.phone CHECK + btrim() trigger.
function dbAccepts(value) {
  const p = value.replace(/^ +| +$/g, '') // btrim: spaces only
  if (p === '') return true // stored as NULL
  return p.length <= 20 && /^[0-9\s()+.-]+$/.test(p) && /^1?[0-9]{10}$/.test(p.replace(/\D/g, ''))
}

test('U5 phone: frontend accepts a subset of what the database accepts', () => {
  const valid = ['5551234567', '(555) 123-4567', '555.123.4567', '+1 555 123 4567', '1-555-123-4567', ' 555 123 4567 ', '+1 (555) 123-4567']
  const invalid = ['', 'abc', '555123456', '25551234567', '+44 20 7946 0958', '555-123-4567 ext 2', '(555) 123-4567      x', '+1  (555)  123 - 4567  00', '555\t123\t4567', '555\u00a0123\u00a04567', '５５５１２３４５６７']
  for (const v of valid) { assert.equal(isValidUSPhone(v), true, v); assert.equal(dbAccepts(v.trim()), true, `db ${v}`) }
  for (const v of invalid) assert.equal(isValidUSPhone(v), false, JSON.stringify(v))
  // Exhaustive-ish fuzz: every value accepted by the frontend must pass the DB rule.
  const alphabet = '0123456789 ()+.-1\t'
  let seed = 7
  const rnd = (n) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n)
  for (let i = 0; i < 200000; i++) {
    const len = 9 + rnd(14)
    let s = ''
    for (let j = 0; j < len; j++) s += alphabet[rnd(alphabet.length)]
    if (isValidUSPhone(s)) assert.equal(dbAccepts(s.trim()), true, JSON.stringify(s))
  }
})

test('U5 phone: database constraint error gets a clear message', () => {
  const err = { code: '23514', message: 'new row for relation "profiles" violates check constraint "profiles_phone_check"' }
  assert.equal(toUserMessage(err), 'Enter a valid 10-digit US phone number, e.g. (555) 123-4567.')
})

test('U1 PostgREST filter for Upcoming', () => {
  const client = createClient('http://localhost:54321', 'sb_publishable_test', { auth: { persistSession: false } })
  const q = client.from('bookings').select('id').not('status', 'in', `(${['cancelled', 'completed'].join(',')})`)
  assert.match(decodeURIComponent(q.url.toString()), /status=not\.in\.\(cancelled,completed\)/)
})
