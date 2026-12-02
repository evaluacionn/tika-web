#!/usr/bin/env node
/**
 * Concurrency tests against the Data API of an ISOLATED Supabase TEST
 * project (never the main one). They need several real sessions sending
 * requests at the same time, which a single SQL session cannot simulate.
 *
 * Setup and environment variables: supabase/tests/README.md
 *
 * Safety:
 *   - refuses to run unless TIKA_TEST_CONFIRM=isolated-test-project;
 *   - refuses to run if the URL is the one in .env.local (main project);
 *   - never prints keys, passwords or tokens.
 *
 * Data: it creates bookings and pets in the test project and cancels or
 * deletes them at the end. Cancelled bookings stay (bookings are never
 * deleted through the API); that is expected in a test project.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'

const env = (name) => {
  const value = process.env[name]
  if (!value) {
    console.error(`Missing environment variable ${name} (see supabase/tests/README.md).`)
    process.exit(2)
  }
  return value
}

const URL_ = env('TIKA_TEST_SUPABASE_URL').replace(/\/+$/, '')
const KEY = env('TIKA_TEST_SUPABASE_PUBLISHABLE_KEY')
if (process.env.TIKA_TEST_CONFIRM !== 'isolated-test-project') {
  console.error('Set TIKA_TEST_CONFIRM=isolated-test-project to confirm this is NOT the main project.')
  process.exit(2)
}
const envLocal = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '.env.local')
if (existsSync(envLocal)) {
  const mainUrl = /^VITE_SUPABASE_URL=(.*)$/m.exec(readFileSync(envLocal, 'utf8'))?.[1]?.trim().replace(/\/+$/, '')
  if (mainUrl && mainUrl === URL_) {
    console.error('TIKA_TEST_SUPABASE_URL is the main project configured in .env.local. Aborting.')
    process.exit(2)
  }
}

const SLOTS = ['09:00', '10:30', '13:00', '15:30']
const SERVICE = 'essential-bath'

async function signIn(label, emailVar, passwordVar) {
  const client = createClient(URL_, KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data, error } = await client.auth.signInWithPassword({ email: env(emailVar), password: env(passwordVar) })
  if (error) throw new Error(`${label}: sign-in failed (${error.message})`)
  return { client, id: data.user.id, label }
}

const vaToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const addDays = (iso, days) => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

let failures = 0
const check = (condition, message) => {
  console.log(`  ${condition ? 'PASS' : 'FAIL'}  ${message}`)
  if (!condition) failures += 1
}

const rpc = (user, fn, args) => user.client.rpc(fn, args)
const book = (user, petId, date, time) =>
  rpc(user, 'create_booking', { p_pet_id: petId, p_service_slug: SERVICE, p_date: date, p_time: time, p_address_line: '1 Test St, Richmond', p_zip: '23219' })

async function firstPetId(user) {
  const { data, error } = await user.client.from('pets').select('id').eq('owner_id', user.id).order('created_at').limit(1)
  if (error || !data?.length) throw new Error(`${user.label} needs at least one pet`)
  return data[0].id
}

// Free (date, time) pairs for a new booking, on different days, 40+ days ahead.
async function freeSlots(user, count, startOffset) {
  const found = []
  for (let offset = startOffset; found.length < count && offset < 89; offset += 1) {
    const date = addDays(vaToday(), offset)
    const { data, error } = await rpc(user, 'get_slot_availability', { p_service_slug: SERVICE, p_date: date, p_times: SLOTS })
    if (error) throw error
    const row = data.find((r) => r.available)
    if (row) found.push({ date, time: row.slot_time.slice(0, 5) })
  }
  if (found.length < count) throw new Error('Not enough free slots in the test project')
  return found
}

async function activeCount(user) {
  const { data, error } = await user.client.from('bookings').select('status, scheduled_end').eq('customer_id', user.id)
  if (error) throw error
  const now = Date.now()
  return data.filter((b) => ['on_the_way', 'in_progress'].includes(b.status) || (['pending', 'confirmed'].includes(b.status) && new Date(b.scheduled_end) > now)).length
}

async function cancelAll(user, ids) {
  for (const id of ids) await rpc(user, 'cancel_booking', { p_booking_id: id, p_reason: 'concurrency test cleanup' })
}

const admin = await signIn('admin', 'TIKA_TEST_ADMIN_EMAIL', 'TIKA_TEST_ADMIN_PASSWORD')
const a = await signIn('customer A', 'TIKA_TEST_CUSTOMER_A_EMAIL', 'TIKA_TEST_CUSTOMER_A_PASSWORD')
const b = await signIn('customer B', 'TIKA_TEST_CUSTOMER_B_EMAIL', 'TIKA_TEST_CUSTOMER_B_PASSWORD')

const { data: staff, error: staffError } = await admin.client.from('profiles').select('id, email, is_active').eq('role', 'staff')
if (staffError) throw staffError
const secondGroomerEmail = env('TIKA_TEST_SECOND_GROOMER_EMAIL').toLowerCase()
const groomer2 = staff.find((s) => s.email?.toLowerCase() === secondGroomerEmail)
const groomer1 = staff.find((s) => s.is_active && s !== groomer2)
if (staff.filter((s) => s.is_active).length !== 1 || !groomer1 || !groomer2 || groomer2.is_active) {
  console.error('The test project must have exactly 1 active groomer plus the second groomer (role staff, INACTIVE).')
  process.exit(2)
}
const setAccess = (userId, isActive, role = 'staff') =>
  rpc(admin, 'admin_update_user_access', { p_user_id: userId, p_role: role, p_is_active: isActive })

// Upcoming active bookings never exceed active groomers at any moment.
async function capacityInvariantHolds() {
  const [{ data: rows }, { count: groomers }] = await Promise.all([
    admin.client.from('bookings').select('scheduled_start, scheduled_end').neq('status', 'cancelled').gt('scheduled_end', new Date().toISOString()),
    admin.client.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'staff').eq('is_active', true),
  ])
  const now = Date.now()
  return rows.every((b) => {
    const at = Math.max(new Date(b.scheduled_start).getTime(), now)
    const overlapping = rows.filter((o) => new Date(o.scheduled_start).getTime() <= at && at < new Date(o.scheduled_end).getTime())
    return overlapping.length <= groomers
  })
}
const petA = await firstPetId(a)
const petB = await firstPetId(b)

console.log('TIKA concurrency tests (isolated test project)\n')

// 1. Two customers race for the last free slot (capacity 1).
console.log('1. Last free slot')
for (const slot of await freeSlots(a, 5, 40)) {
  const results = await Promise.all([book(a, petA, slot.date, slot.time), book(b, petB, slot.date, slot.time)])
  const ok = results.filter((r) => !r.error)
  const rejected = results.filter((r) => r.error && /no longer available/i.test(r.error.message))
  check(ok.length === 1 && rejected.length === 1, `${slot.date} ${slot.time}: 1 booked, 1 rejected (got ${ok.length}/${rejected.length})`)
  if (results[0].data) await cancelAll(a, [results[0].data.id])
  if (results[1].data) await cancelAll(b, [results[1].data.id])
}

// 2. One customer fires 6 bookings at once: never more than 4 active.
console.log('2. Active-booking limit under concurrency')
{
  const before = await activeCount(a)
  const slots = await freeSlots(a, 6, 50)
  const results = await Promise.all(slots.map((s) => book(a, petA, s.date, s.time)))
  const created = results.filter((r) => !r.error).map((r) => r.data.id)
  const limited = results.filter((r) => r.error && /up to 4 active bookings/i.test(r.error.message))
  check(created.length === Math.max(0, 4 - before), `created ${created.length}, expected ${Math.max(0, 4 - before)}`)
  check(created.length + limited.length === 6, `every other request refused by the limit (${limited.length})`)
  check((await activeCount(a)) <= 4, 'customer A never exceeds 4 active bookings')
  await cancelAll(a, created)
}

// 3. One customer registers many pets at once: never more than 10.
console.log('3. Pet limit under concurrency')
{
  const { count } = await b.client.from('pets').select('id', { count: 'exact', head: true }).eq('owner_id', b.id)
  const attempts = 10 - count + 3
  const results = await Promise.all(
    Array.from({ length: attempts }, (_, i) => b.client.from('pets').insert({ name: `Concurrency ${i}`, size: 'small' }).select('id').single())
  )
  const created = results.filter((r) => !r.error).map((r) => r.data.id)
  const { count: after } = await b.client.from('pets').select('id', { count: 'exact', head: true }).eq('owner_id', b.id)
  check(after === 10, `customer B ends with exactly 10 pets (got ${after})`)
  check(created.length === 10 - count, `created ${created.length}, expected ${10 - count}`)
  for (const id of created) await b.client.from('pets').delete().eq('id', id)
}

// 4. Deactivation racing with booking creation: no active booking survives.
console.log('4. Deactivation vs. new bookings')
{
  const slots = await freeSlots(b, 3, 60)
  const [deactivation] = await Promise.all([
    rpc(admin, 'admin_update_user_access', { p_user_id: b.id, p_role: 'customer', p_is_active: false }),
    ...slots.map((s) => book(b, petB, s.date, s.time)),
  ])
  check(!deactivation.error, `deactivation succeeded${deactivation.error ? ` (${deactivation.error.message})` : ''}`)
  const { data: rows } = await admin.client.from('bookings').select('status, scheduled_end').eq('customer_id', b.id)
  const stillActive = rows.filter((r) => ['pending', 'confirmed'].includes(r.status) && new Date(r.scheduled_end) > Date.now())
  check(stillActive.length === 0, `no active future booking left for the deactivated customer (found ${stillActive.length})`)
  const { error: reactivation } = await rpc(admin, 'admin_update_user_access', { p_user_id: b.id, p_role: 'customer', p_is_active: true })
  check(!reactivation, 'customer B reactivated for the next run')
}

// 5. Removing a groomer races with a booking that needs that groomer.
//    Capacity 2, one booking already in the slot: exactly one of the two
//    operations may succeed, never both.
console.log('5. Groomer removal vs. new booking')
for (const slot of await freeSlots(a, 5, 70)) {
  const { error: activation } = await setAccess(groomer2.id, true)
  if (activation) throw new Error(`could not activate the second groomer (${activation.message})`)
  const first = await book(a, petA, slot.date, slot.time)
  if (first.error) throw new Error(`setup booking failed (${first.error.message})`)
  const [removal, second] = await Promise.all([setAccess(groomer2.id, false), book(b, petB, slot.date, slot.time)])
  const removed = !removal.error
  const booked = !second.error
  check(removed !== booked, `${slot.date} ${slot.time}: ${removed ? 'groomer removed, booking refused' : booked ? 'booking accepted, removal refused' : 'both refused'}`)
  if (!removed) check(/more bookings than available groomers/i.test(removal.error.message), '  removal refused for capacity')
  if (!booked) check(/no longer available/i.test(second.error.message), '  booking refused for capacity')
  check(await capacityInvariantHolds(), '  no moment over capacity')
  await cancelAll(a, [first.data.id])
  if (booked) await cancelAll(b, [second.data.id])
  if (!removed) {
    const { error } = await setAccess(groomer2.id, false)
    if (error) throw new Error(`could not deactivate the second groomer (${error.message})`)
  }
}

// 6. Removing the LAST groomer races with a booking.
console.log('6. Last groomer removal vs. new booking')
{
  const { count: upcoming } = await admin.client.from('bookings').select('id', { count: 'exact', head: true })
    .neq('status', 'cancelled').gt('scheduled_end', new Date().toISOString())
  if (upcoming > 0) {
    console.log(`  SKIP  ${upcoming} upcoming booking(s) in the project: the last groomer cannot be removed at all`)
  } else {
    for (const slot of await freeSlots(a, 3, 75)) {
      const [removal, booking] = await Promise.all([setAccess(groomer1.id, false), book(a, petA, slot.date, slot.time)])
      const removed = !removal.error
      const booked = !booking.error
      check(removed !== booked, `${slot.date} ${slot.time}: ${removed ? 'groomer removed, booking refused' : booked ? 'booking accepted, removal refused' : 'both refused'}`)
      if (!booked) check(/not accepting bookings/i.test(booking.error.message), '  booking refused: no groomers')
      check(await capacityInvariantHolds(), '  no moment over capacity')
      if (booked) await cancelAll(a, [booking.data.id])
      if (removed) {
        const { error } = await setAccess(groomer1.id, true)
        if (error) throw new Error(`could not reactivate the groomer (${error.message})`)
      }
    }
  }
}

console.log('7. Final state')
check(await capacityInvariantHolds(), 'no upcoming moment over capacity in the whole project')

console.log(failures ? `\n${failures} check(s) failed.` : '\nAll concurrency checks passed.')
process.exit(failures ? 1 : 0)
