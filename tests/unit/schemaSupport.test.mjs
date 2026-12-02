// Compatibility layer between the frontend and the two database versions.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  FeatureUnavailableError,
  RULES_PROBE_FUNCTION,
  callWithLegacyFallback,
  classifyRulesProbe,
  createRulesDetector,
  isMissingColumn,
  isMissingFunction,
  rulesStatusFor,
  selectWithOptionalColumn,
} from '../../src/lib/schemaSupport.js'
import { toUserMessage } from '../../src/lib/errors.js'

// Errors as supabase-js returns them.
const missingFn = (name) => ({
  code: 'PGRST202',
  message: `Could not find the function public.${name} without parameters in the schema cache`,
})
const missingColumn = (column) => ({ code: '42703', message: `column booking_price_adjustments.${column} does not exist` })
const NOT_LEGACY_ERRORS = {
  permission: { code: '42501', message: 'permission denied for function get_reschedule_availability' },
  notAuthorized: { code: '42501', message: 'Not authorized' },
  notFound: { code: 'P0002', message: 'Booking not found' },
  rule: { code: '22023', message: 'This booking can no longer be modified' },
  validation: { code: '23514', message: 'You can have up to 4 active bookings at a time' },
  network: { code: '', message: 'TypeError: Failed to fetch' },
  jwt: { code: 'PGRST301', message: 'JWT expired' },
  otherFunctionMissing: missingFn('some_other_function'),
}

test('only a missing function / column of that name counts as "legacy"', () => {
  assert.equal(isMissingFunction(missingFn('get_my_price_adjustments'), 'get_my_price_adjustments'), true)
  assert.equal(isMissingFunction({ code: '42883', message: 'function public.get_my_price_adjustments(uuid) does not exist' }, 'get_my_price_adjustments'), true)
  for (const [label, err] of Object.entries(NOT_LEGACY_ERRORS)) {
    assert.equal(isMissingFunction(err, 'get_reschedule_availability'), false, label)
    assert.equal(isMissingColumn(err, 'customer_note'), false, label)
  }
  assert.equal(isMissingColumn(missingColumn('customer_note'), 'customer_note'), true)
  assert.equal(isMissingColumn(missingColumn('other'), 'customer_note'), false)
  assert.equal(isMissingFunction(null, 'x'), false)
})

test('callWithLegacyFallback falls back only when the function is missing', async () => {
  let fallbackCalls = 0
  const fallback = async () => {
    fallbackCalls += 1
    return 'legacy-data'
  }
  assert.deepEqual(await callWithLegacyFallback(async () => ({ data: [1], error: null }), 'fn', fallback), { data: [1], legacy: false })
  assert.deepEqual(await callWithLegacyFallback(async () => ({ data: null, error: missingFn('fn') }), 'fn', fallback), {
    data: 'legacy-data',
    legacy: true,
  })
  assert.equal(fallbackCalls, 1)
  for (const [label, err] of Object.entries(NOT_LEGACY_ERRORS)) {
    await assert.rejects(callWithLegacyFallback(async () => ({ data: null, error: err }), 'fn', fallback), (e) => e === err, label)
  }
  assert.equal(fallbackCalls, 1, 'no fallback for auth, RLS, validation, rule or network errors')
})

test('selectWithOptionalColumn retries without the column only when it is missing', async () => {
  const calls = []
  const select = (legacy) => async (columns) => {
    calls.push(columns)
    if (columns.includes('customer_note') && legacy) return { data: null, error: missingColumn('customer_note') }
    return { data: [{ columns }], error: null }
  }
  assert.deepEqual(await selectWithOptionalColumn(select(false), 'a, customer_note', 'a', 'customer_note'), {
    data: [{ columns: 'a, customer_note' }],
    legacy: false,
  })
  assert.deepEqual(await selectWithOptionalColumn(select(true), 'a, customer_note', 'a', 'customer_note'), {
    data: [{ columns: 'a' }],
    legacy: true,
  })
  const rls = { code: '42501', message: 'permission denied for table booking_price_adjustments' }
  await assert.rejects(selectWithOptionalColumn(async () => ({ data: null, error: rls }), 'a, customer_note', 'a', 'customer_note'), (e) => e === rls)
})

test('rules probe: missing function = legacy, permission denied = enforced, network = unknown', () => {
  assert.equal(classifyRulesProbe({ data: [], error: null }), 'enforced')
  assert.equal(classifyRulesProbe({ data: null, error: { code: '42501', message: 'permission denied' } }), 'enforced')
  assert.equal(classifyRulesProbe({ data: null, error: missingFn(RULES_PROBE_FUNCTION) }), 'legacy')
  assert.equal(classifyRulesProbe({ data: null, error: NOT_LEGACY_ERRORS.network }), 'unknown')
  assert.equal(classifyRulesProbe({ data: null, error: NOT_LEGACY_ERRORS.jwt }), 'unknown')
  assert.equal(classifyRulesProbe({ data: null, error: missingFn('another_function') }), 'unknown')
})

test('technical errors are never shown raw; app-written messages are', () => {
  assert.equal(toUserMessage(missingFn('get_my_price_adjustments')), 'Something went wrong. Please try again.')
  assert.equal(toUserMessage(missingColumn('customer_note')), 'Something went wrong. Please try again.')
  const unavailable = new FeatureUnavailableError('Messages for the customer are not available yet, so the price was not changed.')
  assert.equal(toUserMessage(unavailable), unavailable.message)
})

test('detector: enforced / legacy are cached per user; unknown is retried', async () => {
  const answers = []
  let calls = 0
  const detect = createRulesDetector(async () => {
    calls += 1
    return answers.shift()
  })
  answers.push({ data: [], error: null })
  assert.equal(await detect('groomer'), 'enforced')
  assert.equal(await detect('groomer'), 'enforced')
  assert.equal(calls, 1, 'cached for the same user')

  answers.push({ data: null, error: missingFn(RULES_PROBE_FUNCTION) })
  assert.equal(await detect('customer'), 'legacy')
  assert.equal(await detect('customer'), 'legacy')
  assert.equal(calls, 2, 'one probe per user')

  answers.push({ data: null, error: { code: '', message: 'TypeError: Failed to fetch' } }, { data: [], error: null })
  assert.equal(await detect('anon'), 'unknown')
  assert.equal(await detect('anon'), 'enforced', 'unknown is not cached')
  assert.equal(calls, 4)
})

test('detector: a throwing or rejecting probe is "unknown"; concurrent callers share one probe', async () => {
  assert.equal(await createRulesDetector(() => { throw new Error('boom') })('x'), 'unknown')
  assert.equal(await createRulesDetector(() => Promise.reject(new Error('offline')))('x'), 'unknown')
  let calls = 0
  let release
  const detect = createRulesDetector(() => {
    calls += 1
    return new Promise((resolve) => { release = () => resolve({ data: [], error: null }) })
  })
  const both = Promise.all([detect('u'), detect('u')])
  await new Promise((r) => setImmediate(r))
  release()
  assert.deepEqual(await both, ['enforced', 'enforced'])
  assert.equal(calls, 1)
})

test('UI state: only "enforced" presents the new rules; another user\'s answer is never reused', () => {
  assert.deepEqual(rulesStatusFor({ key: null, status: 'checking' }, 'u1'), { status: 'checking', enforced: false })
  assert.deepEqual(rulesStatusFor({ key: 'u1', status: 'enforced' }, 'u1'), { status: 'enforced', enforced: true })
  assert.deepEqual(rulesStatusFor({ key: 'u1', status: 'legacy' }, 'u1'), { status: 'legacy', enforced: false })
  assert.deepEqual(rulesStatusFor({ key: 'u1', status: 'unknown' }, 'u1'), { status: 'unknown', enforced: false })
  // Signed in as someone else: back to "checking" until their probe answers.
  assert.deepEqual(rulesStatusFor({ key: 'anon', status: 'enforced' }, 'u2'), { status: 'checking', enforced: false })
})
