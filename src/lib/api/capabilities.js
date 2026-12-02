import { supabase } from '../supabase.js'
import { RULES_PROBE_FUNCTION, createRulesDetector } from '../schemaSupport.js'

/**
 * Whether the database enforces the booking rules of migration
 * 20261201120000: resolves to 'enforced' | 'legacy' | 'unknown'.
 * One probe per session and user ('anon' for visitors); 'unknown' (e.g. no
 * connection) is not cached, so the next screen asks again.
 * The UI only presents those rules when the answer is 'enforced'.
 */
export const detectBookingRules = supabase
  ? createRulesDetector(() => supabase.rpc(RULES_PROBE_FUNCTION))
  : () => Promise.resolve('unknown')
