#!/usr/bin/env node
/**
 * Local, offline test run of the TIKA migrations on PostgreSQL 17 compiled
 * to WebAssembly (PGlite). Nothing is sent to Supabase.
 *
 *   npm install --no-save @electric-sql/pglite@0.3.7
 *   node supabase/tests/run-local.mjs
 *
 * `--no-save` keeps package.json and package-lock.json unchanged.
 * See supabase/tests/README.md for what each step proves.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const read = (...p) => readFileSync(join(root, ...p), 'utf8')

const STUB = read('tests', 'local', 'supabase_stub.sql')
const INITIAL = read('migrations', '20261125000000_initial_schema.sql')
const MIGRATION = read('migrations', '20261201120000_booking_rules_hardening.sql')
const ROLLBACK = read('scripts', 'rollback_20261201120000_booking_rules_hardening.sql')
const SUITE = read('tests', '20261201120000_booking_rules_hardening.test.sql')

let PGlite, btree_gist
try {
  ;({ PGlite } = await import('@electric-sql/pglite'))
  ;({ btree_gist } = await import('@electric-sql/pglite/contrib/btree_gist'))
} catch {
  console.error('PGlite is not installed. Run: npm install --no-save @electric-sql/pglite@0.3.7')
  process.exit(2)
}

let failures = 0
const step = async (name, fn) => {
  try {
    await fn()
    console.log(`  PASS  ${name}`)
  } catch (error) {
    failures += 1
    console.log(`  FAIL  ${name}\n        ${error.message}`)
  }
}
const assert = (condition, message) => {
  if (!condition) throw new Error(message)
}

async function freshDb() {
  const db = new PGlite({ extensions: { btree_gist } })
  await db.exec(STUB)
  await db.exec(INITIAL)
  return db
}

async function expectError(db, sql, pattern) {
  try {
    await db.exec(sql)
  } catch (error) {
    await db.exec('rollback').catch(() => {})
    assert(pattern.test(error.message), `unexpected error: ${error.message}`)
    return error.message
  }
  throw new Error(`no error, expected ${pattern}`)
}

async function runSuite(db) {
  const message = await expectError(db, SUITE, /TIKA_TESTS_PASSED|TIKA_TEST_FAILED/)
  assert(message.startsWith('TIKA_TESTS_PASSED'), message)
  return message
}

// Everything that defines behaviour: function bodies + flags, policies, columns, constraints, grants.
async function schemaFingerprint(db) {
  const { rows } = await db.query(String.raw`
    select 'fn ' || p.oid::regprocedure::text || ' ' || md5(btrim(regexp_replace(p.prosrc, '\s+', ' ', 'g')))
           || ' ' || p.prosecdef || ' ' || coalesce(p.proconfig::text, '') || ' ' || coalesce(p.proacl::text, '') as item
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private')
    union all
    select 'policy ' || tablename || ' ' || policyname || ' ' || cmd || ' ' || coalesce(qual, '') || ' ' || coalesce(with_check, '')
      from pg_policies where schemaname = 'public'
    union all
    select 'column ' || table_name || '.' || column_name || ' ' || data_type || ' ' || is_nullable
      from information_schema.columns where table_schema = 'public'
    union all
    select 'constraint ' || conrelid::regclass::text || ' ' || conname || ' ' || pg_get_constraintdef(oid)
      from pg_constraint where connamespace = 'public'::regnamespace
    union all
    select 'grant ' || table_name || '.' || column_name || ' ' || grantee || ' ' || privilege_type
      from information_schema.column_privileges where table_schema = 'public' and grantee in ('anon', 'authenticated')
    order by 1`)
  return rows.map((r) => r.item)
}

const diff = (a, b) => [...a.filter((x) => !b.includes(x)).map((x) => `- ${x}`), ...b.filter((x) => !a.includes(x)).map((x) => `+ ${x}`)]

console.log('TIKA migration tests (PGlite, offline)\n')

// 1. Upgrade of a database that already has data: backfill without side effects.
await step('1. Backfill of duration_minutes has no side effects', async () => {
  const db = await freshDb()
  await db.exec(String.raw`
    insert into auth.users (id, email) values
      ('b0000000-0000-4000-8000-000000000001', 'c@tika-tests.invalid'),
      ('b0000000-0000-4000-8000-000000000002', 's@tika-tests.invalid');
    update public.profiles set full_name = 'Customer', phone = '5550100000' where id = 'b0000000-0000-4000-8000-000000000001';
    update public.profiles set full_name = 'Groomer', role = 'staff' where id = 'b0000000-0000-4000-8000-000000000002';
    insert into public.pets (id, owner_id, name, size) values ('b0000000-0000-4000-8000-0000000000a1', 'b0000000-0000-4000-8000-000000000001', 'Rex', 'small');
    insert into public.bookings (customer_id, pet_id, service_id, scheduled_start, address_line, zip)
    select 'b0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-0000000000a1', s.id,
           ((now() at time zone 'America/New_York')::date + d + time '09:00') at time zone 'America/New_York', '1 Main St', '23219'
    from public.services s cross join (values (5, 'essential-bath'), (6, 'full-grooming'), (7, 'vip-treatment')) v(d, slug)
    where s.slug = v.slug;
    update public.bookings set updated_at = '2026-01-01T00:00:00Z';`)
  const before = (await db.query(`select id, scheduled_end, updated_at, price from public.bookings order by id`)).rows
  const historyBefore = (await db.query(`select count(*)::int n from public.booking_status_history`)).rows[0].n

  await db.exec(MIGRATION)

  const after = (await db.query(`select id, scheduled_end, updated_at, price, duration_minutes from public.bookings order by id`)).rows
  const historyAfter = (await db.query(`select count(*)::int n from public.booking_status_history`)).rows[0].n
  assert(JSON.stringify(after.map(({ duration_minutes, ...r }) => r)) === JSON.stringify(before), 'booking rows changed during backfill')
  assert(after.map((r) => r.duration_minutes).sort().join(',') === '120,150,60', `durations: ${after.map((r) => r.duration_minutes)}`)
  assert(historyAfter === historyBefore, 'status history rows were added by the backfill')
})

// 2. Preconditions: the migration refuses to run on a drifted schema or twice.
await step('2a. Migration aborts if a replaced function differs (no partial changes)', async () => {
  const db = await freshDb()
  await db.exec(`create or replace function private.booking_capacity() returns integer language sql stable security definer set search_path = '' as $$ select 5 $$;`)
  await expectError(db, MIGRATION, /differ from 20261125000000_initial_schema\.sql: private\.booking_capacity\(\)/)
  const { rows } = await db.query(`select count(*)::int n from information_schema.columns where table_name = 'bookings' and column_name = 'duration_minutes'`)
  assert(rows[0].n === 0, 'migration left partial changes')
})

await step('2b. Migration refuses to run twice', async () => {
  const db = await freshDb()
  await db.exec(MIGRATION)
  await expectError(db, MIGRATION, /already applied/)
})

// 3. Behaviour.
await step('3. Test suite on the migrated schema', async () => {
  const db = await freshDb()
  await db.exec(MIGRATION)
  console.log(`        ${await runSuite(db)}`)
})

// 4. Rollback restores the initial schema exactly, and the migration can be re-applied.
await step('4. Rollback restores the initial schema; migration re-applies cleanly', async () => {
  const reference = await schemaFingerprint(await freshDb())
  const db = await freshDb()
  await db.exec(MIGRATION)
  await db.exec(ROLLBACK)
  const restored = await schemaFingerprint(db)
  const delta = diff(reference, restored)
  assert(delta.length === 0, `schema differs after rollback:\n        ${delta.join('\n        ')}`)
  await db.exec(MIGRATION)
  await runSuite(db)
})

// 5. Fixtures for manual UI testing (supabase/tests/seed/tika-test-fixtures.sql).
const FIXTURES = read('tests', 'seed', 'tika-test-fixtures.sql')
// The five accounts are read from section 0 of the fixtures script, so this
// test always uses the same addresses as the script itself.
const FIXTURE_ACCOUNTS = [...FIXTURES.matchAll(/\('(\w+)',\s*'([^']+@tika-test\.invalid)',\s*'(\w+)'\)/g)].map(([, key, email, role]) => [
  key,
  email,
  role,
  key !== 'groomer2', // groomer 2 starts inactive (README section 2.4)
])
if (FIXTURE_ACCOUNTS.length !== 5) throw new Error(`expected 5 accounts in section 0 of the fixtures, found ${FIXTURE_ACCOUNTS.length}`)
const emailOf = (key) => FIXTURE_ACCOUNTS.find(([k]) => k === key)[1]

async function fixtureDb({ migrate = true, skip = [], extraEmails = [] } = {}) {
  const db = await freshDb()
  if (migrate) await db.exec(MIGRATION)
  const accounts = FIXTURE_ACCOUNTS.filter(([k]) => !skip.includes(k))
  for (const [k, email, role, active] of accounts) {
    await db.query(`insert into auth.users (id, email) values (gen_random_uuid(), $1)`, [email])
    await db.query(`update public.profiles set role = $2, is_active = $3, full_name = $4, phone = '(555) 010-0001' where email = $1`, [
      email,
      role,
      active,
      `Test ${k}`,
    ])
  }
  for (const email of extraEmails) await db.query(`insert into auth.users (id, email) values (gen_random_uuid(), $1)`, [email])
  return db
}

const scalar = async (db, sql, params = []) => Object.values((await db.query(sql, params)).rows[0])[0]
const uid = (db, k) => scalar(db, `select id::text from public.profiles where email = $1`, [emailOf(k)])

// Runs `sql` as a simulated API user (same technique as the SQL suite).
async function asUser(db, userId, sql) {
  await db.exec('begin')
  await db.query(`select set_config('role', 'authenticated', true), set_config('request.jwt.claims', $1, true)`, [
    JSON.stringify({ sub: userId, role: 'authenticated' }),
  ])
  try {
    return (await db.query(sql)).rows
  } finally {
    await db.exec('rollback')
  }
}
async function asAnon(db, sql) {
  await db.exec('begin')
  await db.query(`select set_config('role', 'anon', true), set_config('request.jwt.claims', '{"role":"anon"}', true)`)
  try {
    return (await db.query(sql)).rows
  } finally {
    await db.exec('rollback')
  }
}

await step('5a. Fixtures refuse a database with any non-test account (nothing changed)', async () => {
  const db = await fixtureDb({ extraEmails: ['real.person@example.com'] })
  await expectError(db, FIXTURES, /TIKA fixtures aborted, nothing was changed: 1 account\(s\) in auth\.users outside @tika-test\.invalid; 1 profile/)
  assert((await scalar(db, `select count(*)::int from public.bookings`)) === 0, 'bookings were created')
  assert((await scalar(db, `select count(*)::int from public.pets`)) === 0, 'pets were created')
})

await step('5b. Fixtures require the five expected accounts, roles and the migration', async () => {
  await expectError(await fixtureDb({ skip: ['customer_b'] }), FIXTURES, /missing test account customer_b/)
  const wrongRole = await fixtureDb()
  await wrongRole.query(`update public.profiles set role = 'customer' where email = $1`, [emailOf('groomer1')])
  await expectError(wrongRole, FIXTURES, /groomer1 has role customer, expected staff/)
  await expectError(await fixtureDb({ migrate: false }), FIXTURES, /migration 20261201120000 is not applied/)
})

await step('5c. Fixtures run twice and give each role the expected view', async () => {
  const db = await fixtureDb()
  await db.exec(FIXTURES)
  await db.exec(FIXTURES) // re-runnable: previous fixture rows are replaced
  const fixtureBookings = await scalar(db, `select count(*)::int from public.bookings where address_line = '1 Fixture Way, Richmond'`)
  assert(fixtureBookings === 7, `fixture bookings: ${fixtureBookings}`)

  const a = await uid(db, 'customer_a')
  const b = await uid(db, 'customer_b')
  const g1 = await uid(db, 'groomer1')
  assert((await scalar(db, `select private.active_booking_count($1)`, [a])) === 3, 'customer A must have 3 active bookings')
  assert((await scalar(db, `select private.pet_count($1)`, [b])) === 9, 'customer B must have 9 pets')

  const groomerCompleted = await asUser(db, g1, `select count(*)::int n from public.bookings where status = 'completed'`)
  assert(groomerCompleted[0].n === 1, `groomer sees ${groomerCompleted[0].n} completed visits (expected only the 2-day-old one)`)
  const cancelled = await asUser(db, g1, `select * from public.list_my_cancelled_assignments()`)
  assert(cancelled.length === 1 && !('customer_id' in cancelled[0]) && !('address_line' in cancelled[0]), 'cancelled list')
  const groomerSeesCancelled = await asUser(db, g1, `select count(*)::int n from public.bookings where status = 'cancelled'`)
  assert(groomerSeesCancelled[0].n === 0, 'groomer must not read cancelled bookings directly')

  const adjustments = await asUser(
    db,
    a,
    `select a.* from public.bookings b cross join lateral public.get_my_price_adjustments(b.id) a order by a.new_price`
  )
  assert(adjustments.length === 2, `customer A adjustments: ${adjustments.length}`)
  assert(Object.keys(adjustments[0]).sort().join() === 'adjusted_at,customer_note,new_price,old_price', 'no internal reason for customers')
  assert(adjustments[0].customer_note === null && /remove mats/.test(adjustments[1].customer_note), 'customer notes')
  const otherCustomer = await asUser(db, b, `select count(*)::int n from public.bookings b, public.get_my_price_adjustments(b.id)`)
  assert(otherCustomer[0].n === 0, 'customer B must not see A adjustments')

  const retiredForA = await asUser(db, a, `select count(*)::int n from public.services where slug = 'fixture-retired-spa'`)
  const retiredForAnon = await asAnon(db, `select count(*)::int n from public.services where slug = 'fixture-retired-spa'`)
  assert(retiredForA[0].n === 1 && retiredForAnon[0].n === 0, 'retired service visible to its customer only')
})

// 6. Staff access is granted per customer / pet by ANY valid booking: it stays
//    while another one exists and goes with the last one (same expectations as
//    supabase/tests/api/access.test.mjs, here with the real RLS on PGlite).
async function runAsCommit(db, userId, sql, params = []) {
  await db.exec('begin')
  await db.query(`select set_config('role', 'authenticated', true), set_config('request.jwt.claims', $1, true)`, [
    JSON.stringify({ sub: userId, role: 'authenticated' }),
  ])
  const rows = (await db.query(sql, params)).rows
  await db.exec('commit')
  return rows
}

await step('6. Staff profile access: kept while another valid booking exists, removed with the last', async () => {
  const db = await fixtureDb()
  await db.exec(FIXTURES)
  const [admin, g1, g2, a, b] = await Promise.all(['admin', 'groomer1', 'groomer2', 'customer_a', 'customer_b'].map((k) => uid(db, k)))
  await db.query(`update public.profiles set is_active = true where id = $1`, [g2])

  const book = async (customer, days, time) => {
    const pet = await scalar(db, `select id::text from public.pets where owner_id = $1 order by created_at limit 1`, [customer])
    const [row] = await runAsCommit(
      db,
      customer,
      `select (public.create_booking($1, 'essential-bath', (now() at time zone 'America/New_York')::date + $2::int, $3::time, '1 Local St', '23219')).id::text as id`,
      [pet, days, time]
    )
    return { id: row.id, pet }
  }
  const assign = (id, staff) => runAsCommit(db, admin, `select public.assign_booking($1, $2)`, [id, staff])
  const cancel = (id) => runAsCommit(db, admin, `select public.cancel_booking($1, 'local test')`, [id])
  const sees = async (staff, table, column, value) =>
    (await asUser(db, staff, `select count(*)::int n from public.${table} where ${column} = '${value}'`))[0].n > 0

  // Groomer 1 keeps customer A: the fixtures give them other valid bookings.
  const x = await book(a, 40, '10:30')
  await assign(x.id, g1)
  await cancel(x.id)
  assert(!(await sees(g1, 'bookings', 'id', x.id)), 'g1 must not read the cancelled X')
  assert(await sees(g1, 'profiles', 'id', a), 'g1 must still read customer A (fixture a_confirmed / a_done_2d)')

  // Groomer 2, no other bookings: two bookings of customer B for the same pet.
  assert(!(await sees(g2, 'profiles', 'id', b)), 'precondition: g2 must not read customer B')
  const q1 = await book(b, 41, '09:00')
  const q2 = await book(b, 42, '09:00')
  await assign(q1.id, g2)
  await assign(q2.id, g2)
  await runAsCommit(db, g2, `select public.update_staff_notes($1, 'note')`, [q1.id])
  await cancel(q1.id)
  assert(!(await sees(g2, 'bookings', 'id', q1.id)), 'g2 must not read the cancelled Q1')
  assert(!(await sees(g2, 'booking_staff_notes', 'booking_id', q1.id)), 'g2 must not read Q1 notes')
  assert(!(await sees(g2, 'booking_status_history', 'booking_id', q1.id)), 'g2 must not read Q1 history')
  assert(await sees(g2, 'profiles', 'id', b), 'g2 must still read customer B (Q2 is valid)')
  assert(await sees(g2, 'pets', 'id', q1.pet), 'g2 must still read the pet (Q2 is valid)')
  await cancel(q2.id)
  assert(!(await sees(g2, 'profiles', 'id', b)), 'g2 must no longer read customer B after the last valid booking')
  assert(!(await sees(g2, 'pets', 'id', q1.pet)), 'g2 must no longer read the pet after the last valid booking')
})

// 7. Read-only preflight / postflight scripts used for the production release.
const PREFLIGHT = read('scripts', 'preflight_20261201120000.sql')
const POSTFLIGHT = read('scripts', 'postflight_20261201120000.sql')
const notOk = async (db, sql) => (await db.query(sql)).rows.filter((r) => r.ok !== true).map((r) => r.id).join(',')
// One active groomer, as in the main project (P10 expects at least one).
const ACTIVE_GROOMER = `
  insert into auth.users (id, email) values ('d0000000-0000-4000-8000-000000000001', 'g@tika-tests.invalid');
  update public.profiles set role = 'staff', full_name = 'Groomer' where id = 'd0000000-0000-4000-8000-000000000001';`

await step('7. Preflight / postflight: pass before / after, block when they must', async () => {
  // Initial schema applied with CRLF line endings, like the main project.
  const db = new PGlite({ extensions: { btree_gist } })
  await db.exec(STUB)
  await db.exec(INITIAL.replace(/\r?\n/g, '\r\n'))
  await db.exec(ACTIVE_GROOMER)
  assert((await notOk(db, PREFLIGHT)) === '', 'preflight must pass on the initial schema')
  await expectError(db, POSTFLIGHT, /does not exist/)
  await db.exec(MIGRATION)
  assert((await notOk(db, POSTFLIGHT)) === '', 'postflight must pass after the migration')
  assert((await notOk(db, PREFLIGHT)) === 'P01,P02,P03,P04,P05,P06', 'preflight must block a second run')
  await db.exec(ROLLBACK)
  assert((await notOk(db, PREFLIGHT)) === '', 'preflight must pass again after the rollback')

  const drifted = await freshDb()
  await drifted.exec(ACTIVE_GROOMER)
  await drifted.exec(`create or replace function private.booking_capacity() returns integer language sql stable security definer set search_path = '' as $$ select 5 $$;`)
  assert((await notOk(drifted, PREFLIGHT)) === 'P04', 'preflight must block a drifted function')
})

console.log(failures ? `\n${failures} step(s) failed.` : '\nAll steps passed.')
process.exit(failures ? 1 : 0)
