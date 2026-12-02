/**
 * Compatibility between this frontend and the two database versions:
 *   - "enforced": migration 20261201120000_booking_rules_hardening is applied;
 *   - "legacy":   only the initial schema (e.g. after the migration's rollback).
 *
 * A fallback is used ONLY when the database answers that a specific function
 * or column of the migration does not exist. Authorization, RLS, validation,
 * business-rule and network errors are always re-thrown unchanged, so they
 * can never be hidden behind the older behaviour.
 *
 * Dependency-free on purpose: tests/unit/schemaSupport.test.mjs runs it in Node.
 */

// PostgREST: function not found in its schema cache. Postgres: undefined function.
const MISSING_FUNCTION_CODES = ['PGRST202', '42883']
// Postgres: undefined column (select). PostgREST: column not in the schema cache (write).
const MISSING_COLUMN_CODES = ['42703', 'PGRST204']

const messageOf = (error) => String(error?.message ?? '')

/** True only if `error` says that function `name` does not exist. */
export function isMissingFunction(error, name) {
  return Boolean(error) && MISSING_FUNCTION_CODES.includes(error.code) && messageOf(error).includes(name)
}

/** True only if `error` says that column `name` does not exist. */
export function isMissingColumn(error, name) {
  return Boolean(error) && MISSING_COLUMN_CODES.includes(error.code) && messageOf(error).includes(name)
}

/** A feature that needs the newer database and cannot be emulated safely. */
export class FeatureUnavailableError extends Error {
  constructor(message) {
    super(message)
    this.name = 'FeatureUnavailableError'
    this.code = 'TIKA_FEATURE_UNAVAILABLE'
  }
}

/**
 * Runs `call` (a Supabase query returning { data, error }). If, and only if,
 * function `fnName` is missing, returns the result of `fallback()` instead.
 * Resolves to { data, legacy }.
 */
export async function callWithLegacyFallback(call, fnName, fallback) {
  const { data, error } = await call()
  if (!error) return { data, legacy: false }
  if (isMissingFunction(error, fnName)) return { data: await fallback(), legacy: true }
  throw error
}

/**
 * Runs `select(columns)` with `fullColumns`; if, and only if, `column` is
 * missing, runs it again with `legacyColumns`. Resolves to { data, legacy }.
 */
export async function selectWithOptionalColumn(select, fullColumns, legacyColumns, column) {
  const first = await select(fullColumns)
  if (!first.error) return { data: first.data, legacy: false }
  if (!isMissingColumn(first.error, column)) throw first.error
  const second = await select(legacyColumns)
  if (second.error) throw second.error
  return { data: second.data, legacy: true }
}

// Function used to detect the migration: callable without arguments and
// harmless for every role (non-staff users simply get an empty list).
export const RULES_PROBE_FUNCTION = 'list_my_cancelled_assignments'

/**
 * Classifies the answer of the probe call:
 *   success                     -> 'enforced'
 *   permission denied (anon)    -> 'enforced' (the function exists)
 *   function missing            -> 'legacy'
 *   anything else (network...)  -> 'unknown'  (never treated as legacy)
 */
export function classifyRulesProbe(result) {
  const error = result?.error
  if (!error) return 'enforced'
  if (isMissingFunction(error, RULES_PROBE_FUNCTION)) return 'legacy'
  if (error.code === '42501') return 'enforced'
  return 'unknown'
}

/**
 * Detector with one cached probe per key (user id, or 'anon'). `probe()`
 * returns a Supabase query ({ data, error }). 'unknown' results — including
 * a probe that throws or rejects — are not cached, so the next caller asks
 * again; concurrent callers share the same pending probe.
 */
export function createRulesDetector(probe) {
  const cache = new Map()
  return function detect(key = 'anon') {
    if (!cache.has(key)) {
      const pending = Promise.resolve()
        .then(probe)
        .then(classifyRulesProbe, () => 'unknown')
        .then((status) => {
          if (status === 'unknown') cache.delete(key)
          return status
        })
      cache.set(key, pending)
    }
    return cache.get(key)
  }
}

/**
 * Status the UI uses for `key`. Until the probe for that key has answered
 * (first render, or right after signing in as someone else) it is
 * 'checking', never a previous user's answer. Only 'enforced' presents the
 * new rules; 'checking', 'legacy' and 'unknown' keep the previous behaviour.
 */
export function rulesStatusFor(state, key) {
  const status = state?.key === key ? state.status : 'checking'
  return { status, enforced: status === 'enforced' }
}
