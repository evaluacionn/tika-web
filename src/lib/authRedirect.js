import { supabase } from './supabase.js'

/**
 * Supabase Auth email links (sign-up confirmation, password recovery) come
 * back to the site root with ?code=... (PKCE). With HashRouter the route
 * lives in the #fragment, so the code has to be exchanged and the URL
 * cleaned up before the router mounts — see src/main.jsx.
 */

const INTENT_KEY = 'tika-auth-intent'
const INTENT_TTL_MS = 24 * 60 * 60 * 1000

// Exactly one of the Redirect URLs allowed in Supabase:
// http://localhost:5173/tika-web/ (dev) or https://<user>.github.io/tika-web/ (prod).
export function getAuthRedirectUrl() {
  return `${window.location.origin}${import.meta.env.BASE_URL}`
}

// Only internal routes ("/booking/review"), never "//evil.com" or full URLs.
export function safeNext(next) {
  return typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') ? next : null
}

// Remembers what an outgoing email link is for and where to land afterwards.
// Stored next to the PKCE code verifier, which also lives in localStorage.
export function saveAuthIntent(type, next = null) {
  try {
    localStorage.setItem(INTENT_KEY, JSON.stringify({ type, next: safeNext(next), at: Date.now() }))
  } catch {
    /* storage unavailable — the callback still works, just lands on the default route */
  }
}

function takeAuthIntent() {
  try {
    const raw = localStorage.getItem(INTENT_KEY)
    localStorage.removeItem(INTENT_KEY)
    if (!raw) return null
    const intent = JSON.parse(raw)
    return Date.now() - intent.at < INTENT_TTL_MS ? intent : null
  } catch {
    return null
  }
}

let pending = null

/**
 * Resolves to null when the URL is not an auth callback, otherwise to
 * { type: 'signed_in', next } | { type: 'recovery' } | { type: 'error', message }.
 * Memoized: safe to call from main.jsx and from AuthProvider (StrictMode).
 */
export function processAuthRedirect() {
  if (!pending) pending = handleRedirect()
  return pending
}

async function handleRedirect() {
  if (!supabase) return null

  const url = new URL(window.location.href)
  const hashParams = url.hash.startsWith('#error') ? new URLSearchParams(url.hash.slice(1)) : null
  const code = url.searchParams.get('code')
  const errorDescription = url.searchParams.get('error_description') || hashParams?.get('error_description')
  if (!code && !errorDescription) return null

  const intent = takeAuthIntent()
  let result

  if (errorDescription) {
    result = { type: 'error', message: errorDescription }
  } else {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code)
    if (error) {
      // Typical cause: the link was opened in a different browser, where the
      // PKCE verifier does not exist. Email confirmation still succeeded.
      result = {
        type: 'error',
        message:
          intent?.type === 'recovery'
            ? 'This password reset link is invalid or has expired. Please request a new one.'
            : 'We could not sign you in from this link. If you just confirmed your email, please sign in with your password.',
      }
    } else if (data?.redirectType === 'PASSWORD_RECOVERY' || intent?.type === 'recovery') {
      result = { type: 'recovery' }
    } else {
      result = { type: 'signed_in', next: intent?.next ?? null }
    }
  }

  const route =
    result.type === 'recovery' ? '/reset-password' : result.type === 'signed_in' ? result.next || '/account/bookings' : '/login'

  // Drop ?code=... and point HashRouter at the target route.
  window.history.replaceState(null, '', `${url.pathname}#${route}`)
  return result
}
