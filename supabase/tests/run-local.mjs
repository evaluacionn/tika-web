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

console.log(failures ? `\n${failures} step(s) failed.` : '\nAll steps passed.')
process.exit(failures ? 1 : 0)
