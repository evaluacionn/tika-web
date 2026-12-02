#!/usr/bin/env node
/**
 * Cross-version compatibility with the REAL frontend code, against the
 * ISOLATED test project:
 *   - previous frontend (Phase 1, git ref TIKA_COMPAT_OLD_REF, default 9b6cb96)
 *   - current frontend (this working tree)
 * on whichever database version the test project has. Run it once with the
 * booking-rules migration applied and once after its rollback
 * (README section 5): together they cover the four combinations.
 *
 * The API modules (src/lib/api/*.js) are loaded through Vite exactly as the
 * app uses them, with VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY set
 * to the TEST project for this process only (.env.local is not modified).
 * Before any request, the script verifies that both module copies point to
 * the test project.
 *
 * TIKA_COMPAT_SELF_CHECK=1 only loads the modules and verifies that
 * configuration, without any network request.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { ROOT, TEST_KEY, TEST_URL, check, createTestBooking, detectSchema, env, failed, keysOf, signIn } from './_testProject.mjs'

const OLD_REF = process.env.TIKA_COMPAT_OLD_REF || '9b6cb96'
const OLD_DIR = join(ROOT, 'node_modules', '.tika-compat', 'phase1')
const API_FILES = ['src/lib/supabase.js', 'src/lib/format.js', 'src/lib/api/bookings.js', 'src/lib/api/account.js']

// 1. Previous frontend, extracted from git (node_modules is ignored by git).
rmSync(OLD_DIR, { recursive: true, force: true })
for (const file of API_FILES) {
  const content = execFileSync('git', ['show', `${OLD_REF}:${file}`], { cwd: ROOT, encoding: 'utf8' })
  mkdirSync(dirname(join(OLD_DIR, file)), { recursive: true })
  writeFileSync(join(OLD_DIR, file), content)
}

// 2. Both copies use the TEST project: inline VITE_* variables take priority
//    over every .env file in Vite.
process.env.VITE_SUPABASE_URL = TEST_URL
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = TEST_KEY
const { createServer } = await import('vite')
const server = await createServer({
  root: ROOT,
  mode: 'test',
  logLevel: 'error',
  appType: 'custom',
  server: { middlewareMode: true, hmr: false },
})

const OLD_BASE = '/node_modules/.tika-compat/phase1/src/lib'
const load = async (base) => ({
  client: (await server.ssrLoadModule(`${base}/supabase.js`)).supabase,
  bookings: await server.ssrLoadModule(`${base}/api/bookings.js`),
  account: await server.ssrLoadModule(`${base}/api/account.js`),
})

let exitCode = 0
try {
  const OLD = await load(OLD_BASE)
  const NEW = await load('/src/lib')
  const { detectBookingRules } = await server.ssrLoadModule('/src/lib/api/capabilities.js')
  const staffDashboard = await server.ssrLoadModule('/src/data/staffDashboard.js')

  const pointsToTest = (mods) => mods.client?.rest?.url === `${TEST_URL}/rest/v1`
  if (!pointsToTest(OLD) || !pointsToTest(NEW)) {
    console.error('The frontend modules are not configured for the TEST project. Aborting before any request.')
    process.exit(2)
  }
  console.log(`Frontend modules loaded: previous (${OLD_REF}) and current, both pointing to the test project.`)
  if (process.env.TIKA_COMPAT_SELF_CHECK === '1') {
    check(typeof OLD.bookings.adjustBookingPrice === 'function' && OLD.bookings.adjustBookingPrice.length === 3, 'previous frontend: 3-argument adjustBookingPrice')
    check(typeof NEW.bookings.getRescheduleAvailability === 'function', 'current frontend: getRescheduleAvailability')
    check(typeof detectBookingRules === 'function', 'current frontend: detectBookingRules')
    check(typeof staffDashboard.buildStaffList === 'function', 'current frontend: buildStaffList')
    console.log('Self-check only: no request was sent.')
  } else {
    await runScenarios(OLD, NEW, detectBookingRules, staffDashboard)
  }
  exitCode = failed() ? 1 : 0
  console.log(failed() ? `\n${failed()} check(s) failed.` : '\nAll compatibility checks passed.')
} catch (error) {
  console.error(`Compatibility test stopped: ${error.message}`)
  exitCode = 1
} finally {
  await server.close()
}
process.exit(exitCode)

// ---------------------------------------------------------------------------

async function runScenarios(OLD, NEW, detectBookingRules, staffDashboard) {
  const SLOTS = ['09:00 AM', '10:30 AM', '01:00 PM', '03:30 PM']
  const admin = await signIn('admin', 'TIKA_TEST_ADMIN_EMAIL', 'TIKA_TEST_ADMIN_PASSWORD')
  const a = await signIn('customer A', 'TIKA_TEST_CUSTOMER_A_EMAIL', 'TIKA_TEST_CUSTOMER_A_PASSWORD')
  const schema = await detectSchema(a)
  const enforced = schema === 'enforced'
  console.log(`Database version: ${schema}\n`)

  // Signs the frontend's own (singleton) client in as another user.
  const as = async (mods, emailVar, passwordVar) => {
    await mods.client.auth.signOut({ scope: 'local' })
    if (!emailVar) return
    const { error } = await mods.client.auth.signInWithPassword({ email: env(emailVar), password: env(passwordVar) })
    if (error) throw new Error(`frontend sign-in failed for ${emailVar}`)
  }
  const ok = async (label, fn) => {
    try {
      const value = await fn()
      check(true, label)
      return value
    } catch (error) {
      check(false, `${label} — ${error.message}`)
      return undefined
    }
  }
  const rejects = async (label, fn, predicate) => {
    try {
      await fn()
      check(false, `${label} — no error`)
    } catch (error) {
      check(predicate(error), `${label} (${error.code || error.message})`)
    }
  }
  const priceOf = async (id) => Number((await admin.client.from('bookings').select('price').eq('id', id).single()).data?.price)

  const x = await createTestBooking(a, 55, 'Compat')
  const { data: xRow } = await admin.client.from('bookings').select('scheduled_start').eq('id', x).single()
  const xDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(xRow.scheduled_start))

  try {
    // --- Previous frontend on this database -------------------------------
    console.log('Previous frontend:')
    await as(OLD, 'TIKA_TEST_CUSTOMER_A_EMAIL', 'TIKA_TEST_CUSTOMER_A_PASSWORD')
    const oldList = await ok('customer: listMyBookings', () => OLD.bookings.listMyBookings(a.id))
    check(Boolean(oldList?.some((r) => r.id === x)), 'customer: the new booking is listed')
    await ok('customer: getMyBooking', () => OLD.bookings.getMyBooking(a.id, x))
    const oldSlots = await ok('customer: getSlotAvailability', () => OLD.bookings.getSlotAvailability('essential-bath', xDate, SLOTS))
    check(oldSlots && Object.keys(oldSlots).length === 4, 'customer: availability for the 4 slots')
    await ok('customer: getStatusHistory', () => OLD.bookings.getStatusHistory(x))
    await ok('customer: listMyPets', () => OLD.account.listMyPets(a.id))

    await as(OLD, 'TIKA_TEST_ADMIN_EMAIL', 'TIKA_TEST_ADMIN_PASSWORD')
    await ok('admin: listDashboardBookings', () => OLD.bookings.listDashboardBookings({ excludeStatuses: ['cancelled', 'completed'] }))
    await ok('admin: listActiveStaff', () => OLD.bookings.listActiveStaff())
    await ok('admin: listPriceAdjustments', () => OLD.bookings.listPriceAdjustments(x))
    await ok('admin: adjustBookingPrice with the 3 original arguments', () => OLD.bookings.adjustBookingPrice(x, 71.25, 'Compat: previous frontend'))
    check((await priceOf(x)) === 71.25, 'admin: price changed by the previous frontend')
    await as(OLD)

    // --- Current frontend on this database --------------------------------
    console.log('\nCurrent frontend:')
    await as(NEW, 'TIKA_TEST_CUSTOMER_A_EMAIL', 'TIKA_TEST_CUSTOMER_A_PASSWORD')
    check((await detectBookingRules(a.id)) === schema, `customer: detects the "${schema}" database`)
    await ok('customer: listMyBookings', () => NEW.bookings.listMyBookings(a.id))
    const resched = await ok('customer: getRescheduleAvailability', () =>
      NEW.bookings.getRescheduleAvailability(x, xDate, SLOTS, { fallbackServiceSlug: 'essential-bath' })
    )
    check(resched?.legacy === !enforced, `customer: reschedule availability ${enforced ? 'uses the new RPC' : 'falls back to get_slot_availability'}`)
    const mine = await ok('customer: getMyPriceAdjustments', () => NEW.bookings.getMyPriceAdjustments(x))
    if (enforced) {
      check(Array.isArray(mine) && mine.length >= 1 && mine.every((r) => !('reason' in r)), 'customer: price changes without the internal reason')
      await rejects(
        'customer: someone else’s / unknown booking is an error, not a fallback',
        () => NEW.bookings.getRescheduleAvailability('00000000-0000-4000-8000-000000000000', xDate, SLOTS, { fallbackServiceSlug: 'essential-bath' }),
        (e) => /Booking not found/.test(e.message)
      )
    } else {
      check(mine === null, 'customer: price changes hidden (not offered by this database)')
    }

    await as(NEW) // anonymous
    if (enforced) {
      await rejects(
        'anon: permission error is re-thrown, never replaced by the fallback',
        () => NEW.bookings.getRescheduleAvailability(x, xDate, SLOTS, { fallbackServiceSlug: 'essential-bath' }),
        (e) => e.code === '42501'
      )
    }

    await as(NEW, 'TIKA_TEST_ADMIN_EMAIL', 'TIKA_TEST_ADMIN_PASSWORD')
    const adminList = await ok('admin: listPriceAdjustments', () => NEW.bookings.listPriceAdjustments(x))
    check(adminList?.customerNoteSupported === enforced, `admin: customer messages ${enforced ? 'supported' : 'reported as unavailable'}`)
    check((adminList?.rows ?? []).every((r) => typeof r.reason === 'string'), 'admin: internal reasons are listed')
    await ok('admin: adjustBookingPrice without a customer message', () => NEW.bookings.adjustBookingPrice(x, 72, 'Compat: current frontend', ''))
    check((await priceOf(x)) === 72, 'admin: price changed')
    if (enforced) {
      await ok('admin: adjustBookingPrice with a customer message', () =>
        NEW.bookings.adjustBookingPrice(x, 73, 'Compat: current frontend + note', 'Compat message for the customer')
      )
      const seen = await a.client.rpc('get_my_price_adjustments', { p_booking_id: x })
      check(Boolean(seen.data?.some((r) => r.customer_note === 'Compat message for the customer')), 'customer sees the message')
      await rejects(
        'admin: an invalid message is a validation error, not a fallback',
        () => NEW.bookings.adjustBookingPrice(x, 74, 'Compat: invalid note', 'abc'),
        (e) => /between 5 and 300/.test(e.message)
      )
      check((await priceOf(x)) === 73, 'admin: price unchanged after the validation error')
    } else {
      await rejects(
        'admin: a customer message on this database fails explicitly (never dropped)',
        () => NEW.bookings.adjustBookingPrice(x, 73, 'Compat: current frontend + note', 'Compat message for the customer'),
        (e) => e.code === 'TIKA_FEATURE_UNAVAILABLE'
      )
      check((await priceOf(x)) === 72, 'admin: price NOT changed when the message could not be saved')
    }

    // Regression: a groomer's cancelled visit must appear in "All" and under
    // the Cancelled filter, without personal data.
    const { data: g1Profile } = await admin.client
      .from('profiles')
      .select('id')
      .ilike('email', env('TIKA_TEST_GROOMER_EMAIL'))
      .single()
    check(!(await admin.client.rpc('assign_booking', { p_booking_id: x, p_staff_id: g1Profile?.id })).error, 'setup: X assigned to groomer 1')
    check(!(await admin.client.rpc('cancel_booking', { p_booking_id: x, p_reason: 'Compat: cancelled visit' })).error, 'setup: X cancelled')

    await as(NEW, 'TIKA_TEST_GROOMER_EMAIL', 'TIKA_TEST_GROOMER_PASSWORD')
    const cancelledList = await ok('groomer: listMyCancelledAssignments', () => NEW.bookings.listMyCancelledAssignments())
    check(enforced ? Array.isArray(cancelledList) : cancelledList === null, `groomer: cancelled list ${enforced ? 'available' : 'hidden'}`)
    const tableRows = (await ok('groomer: listDashboardBookings (All)', () => NEW.bookings.listDashboardBookings({ ascending: false }))) ?? []
    check(
      enforced ? !tableRows.some((r) => r.id === x) : tableRows.some((r) => r.id === x),
      enforced ? 'groomer: RLS still hides the cancelled booking row (personal data)' : 'groomer: older RLS returns the cancelled row'
    )
    const all = staffDashboard.buildStaffList({ bookings: tableRows, cancelled: cancelledList, range: 'all', ascending: false })
    const entries = all.filter((r) => r.id === x)
    check(entries.length === 1, 'groomer: the cancelled visit appears once in All')
    const onlyCancelled = staffDashboard.buildStaffList({
      bookings: tableRows,
      cancelled: cancelledList,
      range: 'all',
      ascending: false,
      statusFilter: 'cancelled',
    })
    check(onlyCancelled.some((r) => r.id === x), 'groomer: the Cancelled filter shows it')
    if (enforced) {
      check(
        entries[0]?.restricted === true && !['customer', 'pet', 'address_line', 'price'].some((k) => k in entries[0]),
        'groomer: shown as a restricted entry without personal data'
      )
    }
    await as(NEW)
  } finally {
    await admin.client.rpc('cancel_booking', { p_booking_id: x, p_reason: 'compat test cleanup' })
  }
}
