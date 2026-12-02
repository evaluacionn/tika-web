#!/usr/bin/env node
/**
 * Access and isolation tests against the Data API of the ISOLATED test
 * project: anonymous visitors, customer vs customer, assigned vs unassigned
 * groomer, the staff privacy window, deactivated accounts and direct RPC
 * calls. Works on both database versions and checks what each one must
 * guarantee. Correct with or without the fixtures loaded.
 *
 * Staff access to a customer's profile and pets is granted PER CUSTOMER / PET
 * by ANY of the groomer's bookings inside the window (private.staff_can_view_*).
 * Groomer 1 usually has other bookings (fixtures, manual tests), so:
 *   - groomer 1's expectations are computed from the admin's view of the data,
 *     with the approved business rule written here in JavaScript (independent
 *     of the SQL functions under test);
 *   - the privacy scenarios use groomer 2, who has no bookings, after checking
 *     that precondition.
 *
 * Setup and environment variables: supabase/tests/README.md (sections 2 and 5).
 * Data: creates up to five bookings (all cancelled at the end; the API never
 * deletes bookings), one price change and internal notes. It temporarily
 * activates groomer 2 and deactivates customer B. Cleanup and restoration
 * run even if a check fails or the script stops early.
 */
import { anonClient, check, createTestBooking, detectSchema, failed, keysOf, noRows, signIn } from './_testProject.mjs'

const admin = await signIn('admin', 'TIKA_TEST_ADMIN_EMAIL', 'TIKA_TEST_ADMIN_PASSWORD')
const a = await signIn('customer A', 'TIKA_TEST_CUSTOMER_A_EMAIL', 'TIKA_TEST_CUSTOMER_A_PASSWORD')
const b = await signIn('customer B', 'TIKA_TEST_CUSTOMER_B_EMAIL', 'TIKA_TEST_CUSTOMER_B_PASSWORD')
const g1 = await signIn('groomer 1', 'TIKA_TEST_GROOMER_EMAIL', 'TIKA_TEST_GROOMER_PASSWORD')
const g2 = await signIn('groomer 2', 'TIKA_TEST_SECOND_GROOMER_EMAIL', 'TIKA_TEST_SECOND_GROOMER_PASSWORD')
const anon = { client: anonClient(), label: 'anon' }

const schema = await detectSchema(a)
const enforced = schema === 'enforced'
console.log(`TIKA access tests — database version: ${schema}\n`)

const rpc = (user, fn, args) => user.client.rpc(fn, args)
const setAccess = (userId, role, isActive) => rpc(admin, 'admin_update_user_access', { p_user_id: userId, p_role: role, p_is_active: isActive })
const errorMatches = (result, re) => Boolean(result.error) && re.test(result.error.message)
const section = (title) => console.log(`\n${title}`)

// Whether `user` can read at least one row of `table` where `column` = `value`.
async function canRead(user, table, column, value) {
  const { data, error } = await user.client.from(table).select(column).eq(column, value).limit(1)
  return !error && data.length > 0
}

// Snapshot of what a groomer can read about one booking and its customer / pet.
async function groomerView(groomer, bookingId, customerId, petId) {
  return {
    booking: await canRead(groomer, 'bookings', 'id', bookingId),
    profile: await canRead(groomer, 'profiles', 'id', customerId),
    pet: await canRead(groomer, 'pets', 'id', petId),
    notes: await canRead(groomer, 'booking_staff_notes', 'booking_id', bookingId),
    history: await canRead(groomer, 'booking_status_history', 'booking_id', bookingId),
  }
}

// ---------------------------------------------------------------------------
// Oracle: the approved staff window, written independently of the SQL
// function private.staff_window_allows(). Confirmed, on the way and in
// progress visits always count; completed ones for 7 days after they end.
// ---------------------------------------------------------------------------
const WINDOW_MS = 7 * 24 * 3600 * 1000
const inStaffWindow = (row, now) =>
  ['confirmed', 'on_the_way', 'in_progress'].includes(row.status) ||
  (row.status === 'completed' && new Date(row.scheduled_end).getTime() > now - WINDOW_MS)

// Admin's view: the groomer's bookings, except `excludeId`, that grant access
// to `field` = `value` (customer_id or pet_id). Returns { granted, codes, nearBoundary }.
async function expectedAccess(staffId, field, value, excludeId) {
  const { data, error } = await admin.client
    .from('bookings')
    .select('id, booking_code, status, scheduled_end')
    .eq('assigned_staff_id', staffId)
    .eq(field, value)
  if (error) throw new Error(`oracle query failed: ${error.message}`)
  const now = Date.now()
  const others = data.filter((r) => r.id !== excludeId)
  const granting = others.filter((r) => inStaffWindow(r, now))
  // A completed visit leaving the 7-day window during the test would make
  // the expectation ambiguous; it is reported instead of guessed.
  const nearBoundary = others.some(
    (r) => r.status === 'completed' && Math.abs(new Date(r.scheduled_end).getTime() - (now - WINDOW_MS)) < 5 * 60 * 1000
  )
  return { granted: granting.length > 0, codes: granting.map((r) => r.booking_code), nearBoundary }
}

const { data: g2Profile } = await admin.client.from('profiles').select('id, role, is_active').eq('id', g2.id).single()
if (g2Profile?.role !== 'staff' || g2Profile.is_active) {
  console.error('Groomer 2 must have role staff and be INACTIVE before this test (README section 2.4).')
  process.exit(2)
}

// State to restore, whatever happens.
const created = []
let g2Active = false
let bInactive = false

async function newBooking(user, offset, label) {
  const id = await createTestBooking(user, offset, label)
  created.push(id)
  return id
}
async function bookingPet(id) {
  const { data, error } = await admin.client.from('bookings').select('pet_id').eq('id', id).single()
  if (error) throw new Error(`could not read booking ${id}: ${error.message}`)
  return data.pet_id
}
async function assign(id, groomer, label) {
  const result = await rpc(admin, 'assign_booking', { p_booking_id: id, p_staff_id: groomer.id })
  check(!result.error, `setup: ${label} assigned to ${groomer.label}${result.error ? ` (${result.error.message})` : ''}`)
  return !result.error
}
async function cancel(id, label) {
  const result = await rpc(admin, 'cancel_booking', { p_booking_id: id, p_reason: 'Access test' })
  check(!result.error, `setup: admin cancels ${label}${result.error ? ` (${result.error.message})` : ''}`)
}
async function activateG2() {
  const result = await setAccess(g2.id, 'staff', true)
  g2Active = !result.error
  check(g2Active, `setup: groomer 2 activated temporarily${result.error ? ` (${result.error.message})` : ''}`)
  return g2Active
}
async function deactivateG2() {
  const result = await setAccess(g2.id, 'staff', false)
  if (!result.error) g2Active = false
  check(!result.error, `restore: groomer 2 inactive again${result.error ? ` (${result.error.message})` : ''}`)
}

/** Precondition: groomer 2 has no access at all to this customer and pet. */
async function groomer2HasNoAccess(customer, petId) {
  const viaData = await expectedAccess(g2.id, 'customer_id', customer.id, null)
  const profile = await canRead(g2, 'profiles', 'id', customer.id)
  const pet = await canRead(g2, 'pets', 'id', petId)
  const clean = !viaData.granted && !profile && !pet
  check(
    clean,
    `precondition: groomer 2 has no access to ${customer.label}` +
      (clean ? '' : ` (other bookings: ${viaData.codes.join(', ') || 'none'}; profile=${profile}; pet=${pet}) — scenario skipped`)
  )
  return clean
}

try {
  // --- Test data -----------------------------------------------------------
  const x = await newBooking(a, 45, 'Access')
  const xPet = await bookingPet(x)
  await assign(x, g1, 'X')
  const adjust = await rpc(admin, 'admin_adjust_booking_price', {
    p_booking_id: x,
    p_new_price: 77.5,
    p_reason: 'Access test internal reason',
    ...(enforced ? { p_customer_note: 'Access test message for the customer' } : {}),
  })
  check(!adjust.error, 'setup: admin adjusts the price of X')
  check(!(await rpc(g1, 'update_staff_notes', { p_booking_id: x, p_notes: 'Access test internal note' })).error, 'setup: groomer 1 writes an internal note on X')

  // --- 1. Anonymous visitor: no data, no privileged RPC ---------------------
  section('1. Anonymous visitor')
  for (const table of ['bookings', 'profiles', 'pets', 'booking_staff_notes', 'booking_price_adjustments', 'booking_status_history']) {
    check(noRows(await anon.client.from(table).select('*').limit(5)), `anon: no rows from ${table}`)
  }
  const anonCalls = [
    ['create_booking', { p_pet_id: xPet, p_service_slug: 'essential-bath', p_date: '2030-01-01', p_time: '09:00', p_address_line: 'x', p_zip: '23219' }],
    ['cancel_booking', { p_booking_id: x }],
    ['set_booking_status', { p_booking_id: x, p_status: 'completed' }],
    ['assign_booking', { p_booking_id: x, p_staff_id: g1.id }],
    ['update_staff_notes', { p_booking_id: x, p_notes: 'x' }],
    ['admin_adjust_booking_price', { p_booking_id: x, p_new_price: 1, p_reason: 'anon test' }],
    ['admin_update_user_access', { p_user_id: a.id, p_role: 'admin', p_is_active: true }],
  ]
  if (enforced) {
    anonCalls.push(
      ['get_reschedule_availability', { p_booking_id: x, p_date: '2030-01-01', p_times: ['09:00'] }],
      ['get_my_price_adjustments', { p_booking_id: x }],
      ['list_my_cancelled_assignments', undefined]
    )
  }
  for (const [fn, args] of anonCalls) {
    const result = await rpc(anon, fn, args)
    check(Boolean(result.error), `anon: ${fn} is refused (${result.error?.code ?? 'no error!'})`)
  }

  // --- 2. Customer vs customer ------------------------------------------------
  section('2. Customer vs customer')
  check(noRows(await b.client.from('bookings').select('id').eq('id', x)), 'customer B: cannot read A’s booking')
  check(noRows(await b.client.from('pets').select('id').eq('owner_id', a.id)), 'customer B: cannot read A’s pets')
  check(noRows(await b.client.from('profiles').select('id').eq('id', a.id)), 'customer B: cannot read A’s profile')
  check(noRows(await b.client.from('booking_status_history').select('id').eq('booking_id', x)), 'customer B: cannot read A’s status history')
  check(Boolean((await rpc(b, 'cancel_booking', { p_booking_id: x })).error), 'customer B: cannot cancel A’s booking')
  check(noRows(await b.client.from('bookings').update({ address_line: 'Hijacked' }).eq('id', x).select('id')), 'customer B: cannot change A’s address')
  if (enforced) {
    check(noRows(await rpc(b, 'get_my_price_adjustments', { p_booking_id: x })), 'customer B: no price changes of A’s booking')
    check(
      errorMatches(await rpc(b, 'get_reschedule_availability', { p_booking_id: x, p_date: '2030-01-01', p_times: ['09:00'] }), /Booking not found/),
      'customer B: reschedule availability of A’s booking says "Booking not found"'
    )
  }

  // --- 3. Customer: own data only, never internal data -------------------------
  section('3. Customer: own data only')
  check(noRows(await a.client.from('booking_price_adjustments').select('*').eq('booking_id', x)), 'customer A: cannot read the adjustments table (internal reason)')
  check(noRows(await a.client.from('booking_staff_notes').select('*').eq('booking_id', x)), 'customer A: cannot read internal notes')
  if (enforced) {
    const mine = await rpc(a, 'get_my_price_adjustments', { p_booking_id: x })
    check(!mine.error && mine.data.length === 1, 'customer A: sees the price change of the own booking')
    check(keysOf(mine.data?.[0]) === 'adjusted_at,customer_note,new_price,old_price', 'customer A: only amounts, date and the customer message (no reason, no admin)')
  }
  for (const [fn, args] of [
    ['admin_adjust_booking_price', { p_booking_id: x, p_new_price: 1, p_reason: 'customer test' }],
    ['admin_update_user_access', { p_user_id: a.id, p_role: 'admin', p_is_active: true }],
    ['assign_booking', { p_booking_id: x, p_staff_id: g1.id }],
    ['set_booking_status', { p_booking_id: x, p_status: 'on_the_way' }],
    ['update_staff_notes', { p_booking_id: x, p_notes: 'x' }],
  ]) {
    check(Boolean((await rpc(a, fn, args)).error), `customer A: ${fn} is refused`)
  }
  check(Boolean((await a.client.from('profiles').update({ role: 'admin' }).eq('id', a.id).select('id')).error), 'customer A: cannot change the own role')

  // --- 4. Assigned vs unassigned groomer ------------------------------------
  section('4. Assigned vs unassigned groomer')
  const g1Sees = await g1.client.from('bookings').select('id, customer:profiles!bookings_customer_id_fkey(full_name, phone)').eq('id', x)
  check(!g1Sees.error && g1Sees.data.length === 1 && Boolean(g1Sees.data[0].customer), 'groomer 1 (assigned): reads X with the customer contact')
  check(await canRead(g1, 'booking_staff_notes', 'booking_id', x), 'groomer 1 (assigned): reads the internal note')
  check(noRows(await g1.client.from('booking_price_adjustments').select('*').eq('booking_id', x)), 'groomer 1: cannot read price adjustments')
  for (const [fn, args] of [
    ['admin_adjust_booking_price', { p_booking_id: x, p_new_price: 1, p_reason: 'staff test' }],
    ['admin_update_user_access', { p_user_id: g1.id, p_role: 'admin', p_is_active: true }],
    ['assign_booking', { p_booking_id: x, p_staff_id: g1.id }],
  ]) {
    check(Boolean((await rpc(g1, fn, args)).error), `groomer 1: ${fn} is refused`)
  }

  if (await activateG2()) {
    if (await groomer2HasNoAccess(a, xPet)) {
      const view = await groomerView(g2, x, a.id, xPet)
      check(!view.booking, 'groomer 2 (not assigned): cannot read X')
      check(!view.profile, 'groomer 2 (not assigned): cannot read the customer')
      check(!view.pet, 'groomer 2 (not assigned): cannot read the pet')
      check(!view.notes, 'groomer 2 (not assigned): cannot read the note')
      check(!view.history, 'groomer 2 (not assigned): cannot read the status history')
    }
    check(Boolean((await rpc(g2, 'update_staff_notes', { p_booking_id: x, p_notes: 'x' })).error), 'groomer 2 (not assigned): cannot write the note')
    check(Boolean((await rpc(g2, 'set_booking_status', { p_booking_id: x, p_status: 'on_the_way' })).error), 'groomer 2 (not assigned): cannot change the status')
  }

  // --- 5. Groomer 1: X cancelled; access follows the OTHER valid bookings ----
  section('5. Groomer 1 after X is cancelled (expected result from the admin view)')
  await cancel(x, 'X')
  if (enforced) {
    const expProfile = await expectedAccess(g1.id, 'customer_id', a.id, x)
    const expPet = await expectedAccess(g1.id, 'pet_id', xPet, x)
    const view = await groomerView(g1, x, a.id, xPet)
    check(!view.booking, 'groomer 1: the cancelled X is no longer readable directly')
    check(!view.notes, 'groomer 1: notes of the cancelled X are hidden')
    check(!view.history, 'groomer 1: status history of the cancelled X is hidden')
    check(Boolean((await rpc(g1, 'update_staff_notes', { p_booking_id: x, p_notes: 'late' })).error), 'groomer 1: notes of the cancelled X are not writable')
    if (expProfile.nearBoundary || expPet.nearBoundary) {
      console.log('  INFO  a completed visit is leaving the 7-day window right now; profile/pet checks skipped, run again later')
    } else {
      check(
        view.profile === expProfile.granted,
        `groomer 1: customer A profile ${expProfile.granted ? `still readable (other valid bookings: ${expProfile.codes.join(', ')})` : 'no longer readable (X was the last valid booking)'}`
      )
      check(
        view.pet === expPet.granted,
        `groomer 1: X’s pet ${expPet.granted ? `still readable (other valid bookings: ${expPet.codes.join(', ')})` : 'no longer readable'}`
      )
    }
    const list = await rpc(g1, 'list_my_cancelled_assignments')
    const row = list.data?.find((r) => r.booking_id === x)
    check(Boolean(row), 'groomer 1: X is in list_my_cancelled_assignments')
    check(keysOf(row) === 'booking_code,booking_id,cancelled_at,scheduled_end,scheduled_start,service_name', 'groomer 1: cancelled list has no personal data')
    check(!(await rpc(b, 'list_my_cancelled_assignments')).data?.length, 'customer B: cancelled list is empty for non-staff')
  }

  // --- 6. Privacy window with groomer 2 (no other bookings) ------------------
  if (!enforced) {
    section('6. Privacy window scenarios: skipped (they need the booking-rules migration)')
  } else if (g2Active) {
    // 6a. Cancelling the LAST booking that grants access removes it.
    section('6a. Groomer 2: cancelling the last valid booking removes access')
    const p1 = await newBooking(a, 60, 'Access')
    const p1Pet = await bookingPet(p1)
    if (await groomer2HasNoAccess(a, p1Pet)) {
      if (await assign(p1, g2, 'P1')) {
        check(!(await rpc(g2, 'update_staff_notes', { p_booking_id: p1, p_notes: 'Access test note P1' })).error, 'setup: groomer 2 writes a note on P1')
        const before = await groomerView(g2, p1, a.id, p1Pet)
        check(before.booking && before.profile && before.pet && before.notes && before.history, 'groomer 2 (assigned P1): reads booking, customer, pet, notes and history')
        await cancel(p1, 'P1')
        const after = await groomerView(g2, p1, a.id, p1Pet)
        check(!after.booking, 'groomer 2: cancelled P1 not readable')
        check(!after.profile, 'groomer 2: customer A no longer readable (P1 was the only valid booking)')
        check(!after.pet, 'groomer 2: the pet is no longer readable')
        check(!after.notes, 'groomer 2: P1 notes hidden')
        check(!after.history, 'groomer 2: P1 status history hidden')
        check(Boolean((await rpc(g2, 'update_staff_notes', { p_booking_id: p1, p_notes: 'late' })).error), 'groomer 2: P1 notes not writable')
        const list = await rpc(g2, 'list_my_cancelled_assignments')
        const row = list.data?.find((r) => r.booking_id === p1)
        check(Boolean(row) && keysOf(row) === 'booking_code,booking_id,cancelled_at,scheduled_end,scheduled_start,service_name', 'groomer 2: P1 listed as cancelled, schedule data only')
      }
    }

    // 6b. Access remains while ANOTHER valid booking exists.
    section('6b. Groomer 2: access remains while another valid booking exists')
    const q1 = await newBooking(b, 62, 'Access')
    const q2 = await newBooking(b, 66, 'Access')
    const qPet = await bookingPet(q1)
    check(qPet === (await bookingPet(q2)), 'setup: Q1 and Q2 are for the same pet')
    if (await groomer2HasNoAccess(b, qPet)) {
      if ((await assign(q1, g2, 'Q1')) && (await assign(q2, g2, 'Q2'))) {
        check(!(await rpc(g2, 'update_staff_notes', { p_booking_id: q1, p_notes: 'Access test note Q1' })).error, 'setup: groomer 2 writes a note on Q1')
        await cancel(q1, 'Q1')
        const afterQ1 = await groomerView(g2, q1, b.id, qPet)
        check(!afterQ1.booking, 'groomer 2: cancelled Q1 not readable')
        check(!afterQ1.notes, 'groomer 2: Q1 notes hidden')
        check(!afterQ1.history, 'groomer 2: Q1 status history hidden')
        check(afterQ1.profile, 'groomer 2: customer B still readable (Q2 is valid)')
        check(afterQ1.pet, 'groomer 2: the pet is still readable (Q2 is valid)')
        check(await canRead(g2, 'bookings', 'id', q2), 'groomer 2: Q2 still readable')
        await cancel(q2, 'Q2')
        const afterQ2 = await groomerView(g2, q2, b.id, qPet)
        check(!afterQ2.profile, 'groomer 2: customer B no longer readable once Q2 is cancelled too')
        check(!afterQ2.pet, 'groomer 2: the pet no longer readable')
        check(!afterQ2.booking, 'groomer 2: cancelled Q2 not readable')
      }
    }
  }

  // --- 7. Deactivated accounts -------------------------------------------------
  section('7. Deactivated accounts')
  // Groomer 2's bookings above are all cancelled, so this cannot hit the capacity rule.
  if (g2Active) await deactivateG2()
  if (!g2Active) {
    // Inactive, but still holding a valid Auth session.
    check(noRows(await g2.client.from('bookings').select('id').limit(5)), 'inactive groomer 2: no bookings')
    check(Boolean((await rpc(g2, 'update_staff_notes', { p_booking_id: x, p_notes: 'x' })).error), 'inactive groomer 2: notes refused')
    if (enforced) check(!(await rpc(g2, 'list_my_cancelled_assignments')).data?.length, 'inactive groomer 2: empty cancelled list')
  }

  const y = await newBooking(b, 50, 'Access')
  const deactivate = await setAccess(b.id, 'customer', false)
  bInactive = !deactivate.error
  check(bInactive, 'setup: admin deactivates customer B')
  if (bInactive) {
    check(noRows(await b.client.from('bookings').select('id').limit(5)), 'inactive customer B: no bookings')
    check(noRows(await b.client.from('pets').select('id').limit(5)), 'inactive customer B: no pets')
    check(Boolean((await b.client.from('pets').insert({ name: 'Blocked', size: 'small' }).select('id')).error), 'inactive customer B: cannot add pets')
    check(Boolean((await rpc(b, 'cancel_booking', { p_booking_id: y })).error), 'inactive customer B: cannot cancel')
    const access = await rpc(b, 'get_my_access')
    check(access.data?.[0]?.is_active === false, 'inactive customer B: get_my_access reports the account as inactive')
    const yNow = await admin.client.from('bookings').select('status, cancellation_reason').eq('id', y).single()
    if (enforced) {
      check(yNow.data?.status === 'cancelled' && yNow.data?.cancellation_reason === 'Account deactivated', 'deactivation cancelled B’s upcoming booking')
    } else {
      check(yNow.data?.status === 'pending', 'legacy schema: deactivation leaves B’s booking unchanged')
    }
  }
} catch (error) {
  check(false, `test stopped early: ${error.message}`)
} finally {
  // Cleanup runs whatever happened above. Bookings first, so that groomer 2
  // can always be deactivated (no upcoming bookings depend on them).
  section('Cleanup')
  let cleanupErrors = 0
  for (const id of created) {
    const { data } = await admin.client.from('bookings').select('status').eq('id', id).maybeSingle()
    if (data && data.status !== 'cancelled') {
      const result = await rpc(admin, 'cancel_booking', { p_booking_id: id, p_reason: 'access test cleanup' })
      if (result.error) cleanupErrors += 1
    }
  }
  check(cleanupErrors === 0, `cleanup: all ${created.length} test bookings cancelled`)
  if (g2Active) await deactivateG2()
  if (bInactive) {
    const result = await setAccess(b.id, 'customer', true)
    if (!result.error) bInactive = false
    check(!result.error, `restore: customer B active again${result.error ? ` (${result.error.message})` : ''}`)
  }
  const { data: finalG2 } = await admin.client.from('profiles').select('is_active').eq('id', g2.id).single()
  const { data: finalB } = await admin.client.from('profiles').select('is_active').eq('id', b.id).single()
  check(finalG2?.is_active === false && finalB?.is_active === true, 'restore: final state — groomer 2 inactive, customer B active')
}

console.log(failed() ? `\n${failed()} check(s) failed.` : '\nAll access checks passed.')
process.exit(failed() ? 1 : 0)
