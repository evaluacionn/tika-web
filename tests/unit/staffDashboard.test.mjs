// Staff Portal list: a groomer's cancelled visits (list_my_cancelled_assignments)
// merged into the main list without personal data. Regression for the
// "cancelled visits missing from All / Cancelled filter" report.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildStaffList,
  normalizeCancelledAssignment,
  rangeShowsCancelled,
  statusOptionsFor,
} from '../../src/data/staffDashboard.js'

// Shapes as returned by the bookings table (RLS) and by the RPC.
const booking = (id, status, start, extra = {}) => ({
  id,
  booking_code: `TK-${id.toUpperCase()}`,
  status,
  scheduled_start: start,
  scheduled_end: new Date(Date.parse(start) + 3600e3).toISOString(),
  address_line: '1 Main St',
  service: { name: 'Essential Bath' },
  pet: { name: 'Bella' },
  customer: { full_name: 'Customer A', phone: '(555) 010-0001' },
  ...extra,
})
const rpcRow = (id, code, start) => ({
  booking_id: id,
  booking_code: code,
  service_name: 'Essential Bath',
  scheduled_start: start,
  scheduled_end: new Date(Date.parse(start) + 3600e3).toISOString(),
  cancelled_at: '2026-12-01T15:00:00Z',
})

const TODAY = { from: new Date('2026-12-10T05:00:00Z'), to: new Date('2026-12-11T05:00:00Z') } // 10 Dec, Virginia
const bookings = [
  booking('b1', 'confirmed', '2026-12-10T14:00:00Z'),
  booking('b2', 'completed', '2026-12-08T14:00:00Z'),
]
const cancelled = [
  rpcRow('c1', 'TK-4FDF0987', '2026-12-16T14:00:00Z'), // next week
  rpcRow('c2', 'TK-C4F75A17', '2026-12-10T18:00:00Z'), // today, 1 PM
]
const codes = (list) => list.map((b) => b.booking_code)
const PERSONAL_KEYS = ['customer', 'pet', 'address_line', 'address_apt', 'zip', 'customer_notes', 'customer_id', 'price']

test('All lists the cancelled visits, sorted like the range (newest first)', () => {
  const list = buildStaffList({ bookings, cancelled, range: 'all', ascending: false })
  assert.deepEqual(codes(list), ['TK-4FDF0987', 'TK-C4F75A17', 'TK-B1', 'TK-B2'])
})

test('the Cancelled filter shows exactly the cancelled visits', () => {
  const list = buildStaffList({ bookings, cancelled, range: 'all', ascending: false, statusFilter: 'cancelled' })
  assert.deepEqual(codes(list), ['TK-4FDF0987', 'TK-C4F75A17'])
  assert.ok(list.every((b) => b.restricted && b.status === 'cancelled'))
})

test('Today only lists the cancelled visits of today', () => {
  const list = buildStaffList({ bookings: [bookings[0]], cancelled, range: 'today', bounds: TODAY, ascending: true })
  assert.deepEqual(codes(list), ['TK-B1', 'TK-C4F75A17'])
})

test('Upcoming and Past never list cancelled visits', () => {
  for (const range of ['upcoming', 'past']) {
    assert.equal(rangeShowsCancelled(range), false)
    const list = buildStaffList({ bookings, cancelled, range })
    assert.ok(list.every((b) => !b.restricted), range)
  }
  assert.equal(rangeShowsCancelled('all'), true)
  assert.equal(rangeShowsCancelled('today'), true)
})

test('restricted entries carry schedule data only', () => {
  const entry = normalizeCancelledAssignment(cancelled[0])
  assert.deepEqual(Object.keys(entry).sort(), [
    'booking_code',
    'cancelled_at',
    'id',
    'restricted',
    'scheduled_end',
    'scheduled_start',
    'service',
    'status',
  ])
  for (const key of PERSONAL_KEYS) assert.equal(key in entry, false, key)
  assert.deepEqual(entry.service, { name: 'Essential Bath' })
})

test('search finds cancelled visits by booking code and service', () => {
  assert.deepEqual(codes(buildStaffList({ bookings, cancelled, range: 'all', search: 'tk-4fdf' })), ['TK-4FDF0987'])
  assert.equal(buildStaffList({ bookings, cancelled, range: 'all', search: 'essential' }).length, 4)
  assert.deepEqual(codes(buildStaffList({ bookings, cancelled, range: 'all', ascending: false, search: 'bella' })), ['TK-B1', 'TK-B2'])
})

test('no duplicates when the table also returns the booking (admin / older database)', () => {
  const tableCancelled = booking('c1', 'cancelled', '2026-12-16T14:00:00Z')
  const list = buildStaffList({ bookings: [tableCancelled], cancelled, range: 'all', ascending: false })
  assert.equal(list.filter((b) => b.id === 'c1').length, 1)
  assert.equal(list.find((b) => b.id === 'c1').restricted, undefined, 'the full row wins')
})

test('without the RPC (admin, older database, failed load) the list is unchanged', () => {
  for (const value of [null, undefined]) {
    assert.deepEqual(buildStaffList({ bookings, cancelled: value, range: 'all', ascending: false }), bookings)
  }
  assert.deepEqual(buildStaffList({ bookings, cancelled: [], range: 'all', ascending: false }), bookings)
})

test('status filter options per range and detection state', () => {
  const values = (o) => o.map((x) => x.value)
  // Groomer, rules enforced
  assert.deepEqual(values(statusOptionsFor({ range: 'all', staffWindow: true })), ['confirmed', 'on_the_way', 'in_progress', 'completed', 'cancelled'])
  assert.deepEqual(values(statusOptionsFor({ range: 'today', staffWindow: true })), ['confirmed', 'on_the_way', 'in_progress', 'completed', 'cancelled'])
  assert.deepEqual(values(statusOptionsFor({ range: 'upcoming', staffWindow: true })), ['confirmed', 'on_the_way', 'in_progress'])
  assert.deepEqual(values(statusOptionsFor({ range: 'past', staffWindow: true })), ['confirmed', 'on_the_way', 'in_progress', 'completed'])
  // Admin, or checking / legacy / unknown: previous behaviour
  assert.deepEqual(values(statusOptionsFor({ range: 'all', staffWindow: false })), ['pending', 'confirmed', 'on_the_way', 'in_progress', 'completed', 'cancelled'])
  assert.deepEqual(values(statusOptionsFor({ range: 'upcoming', staffWindow: false })), ['pending', 'confirmed', 'on_the_way', 'in_progress'])
})
