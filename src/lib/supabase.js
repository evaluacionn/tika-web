import { createClient } from '@supabase/supabase-js'

/**
 * Shared Supabase client.
 * Both values are PUBLIC: Vite inlines every VITE_* variable into the built
 * bundle. Access control lives in Postgres (GRANTs + Row Level Security),
 * never in this file.
 */
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabasePublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

export const isSupabaseConfigured = Boolean(supabaseUrl && supabasePublishableKey)

if (!isSupabaseConfigured) {
  console.warn('[TIKA] Supabase is not configured: copy .env.example to .env.local and fill in the values.')
}

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabasePublishableKey, {
      auth: {
        // PKCE returns auth redirects as ?code=... instead of #access_token=...,
        // so they don't collide with HashRouter's #/route fragment.
        flowType: 'pkce',
        persistSession: true,
        autoRefreshToken: true,
        // The ?code=... callback is exchanged by processAuthRedirect()
        // (src/lib/authRedirect.js) BEFORE the router mounts, so the app can
        // decide which #/route to open afterwards.
        detectSessionInUrl: false,
      },
    })
  : null
