/**
 * Shared setup for the API tests that run against the ISOLATED Supabase test
 * project (tika-test). Never the main project.
 *
 * Safety (same rules as concurrency.test.mjs):
 *   - refuses to run unless TIKA_TEST_CONFIRM=isolated-test-project;
 *   - refuses to run if the URL is the one in .env.local (main project);
 *   - never prints keys, passwords or tokens.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')

export function env(name) {
  const value = process.env[name]
  if (!value) {
    console.error(`Missing environment variable ${name} (see supabase/tests/README.md).`)
    process.exit(2)
  }
  return value
}

export const TEST_URL = env('TIKA_TEST_SUPABASE_URL').replace(/\/+$/, '')
export const TEST_KEY = env('TIKA_TEST_SUPABASE_PUBLISHABLE_KEY')

if (process.env.TIKA_TEST_CONFIRM !== 'isolated-test-project') {
  console.error('Set TIKA_TEST_CONFIRM=isolated-test-project to confirm this is NOT the main project.')
  process.exit(2)
}
const envLocal = join(ROOT, '.env.local')
if (existsSync(envLocal)) {
  const mainUrl = /^VITE_SUPABASE_URL=(.*)$/m.exec(readFileSync(envLocal, 'utf8'))?.[1]?.trim().replace(/\/+$/, '')
  if (mainUrl && mainUrl === TEST_URL) {
    console.error('TIKA_TEST_SUPABASE_URL is the main project configured in .env.local. Aborting.')
    process.exit(2)
  }
}

export function anonClient() {
  return createClient(TEST_URL, TEST_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
}

/** Signs in with the credentials in the given environment variables. */
export async function signIn(label, emailVar, passwordVar) {
  const client = anonClient()
  const { data, error } = await client.auth.signInWithPassword({ email: env(emailVar), password: env(passwordVar) })
  if (error) throw new Error(`${label}: sign-in failed (${error.message})`)
  return { client, id: data.user.id, label }
}

let failures = 0
export function check(condition, message) {
  console.log(`  ${condition ? 'PASS' : 'FAIL'}  ${message}`)
  if (!condition) failures += 1
}
export const failed = () => failures

// Database version: 'enforced' (migration 20261201120000 applied) or 'legacy'.
export async function detectSchema(user) {
  const { error } = await user.client.rpc('list_my_cancelled_assignments')
  if (!error) return 'enforced'
  if (error.code === 'PGRST202') return 'legacy'
  throw new Error(`Could not detect the schema version: ${error.code} ${error.message}`)
}

const SLOTS = ['09:00', '10:30', '13:00', '15:30']
export const SERVICE = 'essential-bath'

export const vaToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
export const addDays = (iso, days) => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

/** First free (date, time) for a new booking, `startOffset`+ days ahead. */
export async function freeSlot(user, startOffset) {
  for (let offset = startOffset; offset < 89; offset += 1) {
    const date = addDays(vaToday(), offset)
    const { data, error } = await user.client.rpc('get_slot_availability', { p_service_slug: SERVICE, p_date: date, p_times: SLOTS })
    if (error) throw error
    const row = data.find((r) => r.available)
    if (row) return { date, time: row.slot_time.slice(0, 5) }
  }
  throw new Error('No free slot in the test project')
}

export async function firstPetId(user) {
  const { data, error } = await user.client.from('pets').select('id').eq('owner_id', user.id).order('created_at').limit(1)
  if (error || !data?.length) throw new Error(`${user.label} needs at least one pet`)
  return data[0].id
}

/** Creates a booking for `user` in a free slot; returns its id. */
export async function createTestBooking(user, startOffset, label) {
  const petId = await firstPetId(user)
  const { date, time } = await freeSlot(user, startOffset)
  const { data, error } = await user.client.rpc('create_booking', {
    p_pet_id: petId,
    p_service_slug: SERVICE,
    p_date: date,
    p_time: time,
    p_address_line: `1 ${label} St, Richmond`,
    p_zip: '23219',
  })
  if (error) throw new Error(`${user.label}: could not create a test booking (${error.message})`)
  return data.id
}

/** Keys of an object, sorted (to check that no extra data is returned). */
export const keysOf = (row) => Object.keys(row ?? {}).sort().join(',')

/** Result of a call that must NOT return data: an error or an empty list. */
export const noRows = ({ data, error }) => Boolean(error) || (Array.isArray(data) ? data.length === 0 : data == null)
