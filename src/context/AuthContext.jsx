import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { getAuthRedirectUrl, processAuthRedirect, saveAuthIntent } from '../lib/authRedirect.js'
import { fetchMyProfile, getMyAccess } from '../lib/api/account.js'
import { toUserMessage } from '../lib/errors.js'

/**
 * Central auth state: Supabase session + the user's profile/role read from
 * public.profiles. The role shown here only drives the UI; every read and
 * write is authorized again by RLS in the database.
 */
const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null)
  const [initializing, setInitializing] = useState(true)
  const [profile, setProfile] = useState(null)
  const [profileStatus, setProfileStatus] = useState('idle') // idle | loading | ready | error
  const [notice, setNotice] = useState(null) // { tone, message } shown on the auth pages

  useEffect(() => {
    if (!supabase) {
      setInitializing(false)
      return undefined
    }
    let active = true
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (active) setSession(nextSession)
    })

    // main.jsx already awaited this; here we only read its result.
    processAuthRedirect()
      .catch(() => ({ type: 'error', message: 'We could not complete sign-in from this link. Please sign in again.' }))
      .then(async (result) => {
      if (result?.type === 'error' && active) setNotice({ tone: 'error', message: result.message })
      const { data } = await supabase.auth.getSession()
      if (!active) return
      setSession(data.session)
      setInitializing(false)
    })

    return () => {
      active = false
      listener.subscription.unsubscribe()
    }
  }, [])

  const userId = session?.user?.id ?? null

  const loadProfile = useCallback(async (id) => {
    setProfileStatus('loading')
    try {
      const access = await getMyAccess()
      if (!access?.is_active) {
        // RLS already hides every private row from deactivated accounts;
        // ending the session just makes that explicit in the UI.
        setProfile(null)
        setProfileStatus('idle')
        setNotice({ tone: 'error', message: 'Your account has been deactivated. Please contact TIKA for help.' })
        await supabase.auth.signOut({ scope: 'local' })
        return
      }
      setProfile(await fetchMyProfile(id))
      setProfileStatus('ready')
    } catch (error) {
      setProfile(null)
      setProfileStatus('error')
      setNotice({ tone: 'error', message: toUserMessage(error, 'We could not load your account. Please try again.') })
    }
  }, [])

  useEffect(() => {
    if (!userId) {
      setProfile(null)
      setProfileStatus('idle')
      return
    }
    loadProfile(userId)
  }, [userId, loadProfile])

  const value = useMemo(() => {
    const redirectTo = () => getAuthRedirectUrl()
    const unavailable = () => Promise.resolve({ data: {}, error: new Error('Accounts are not available right now.') })
    const auth = supabase
      ? null
      : { signIn: unavailable, signUp: unavailable, resendConfirmation: unavailable, requestPasswordReset: unavailable, updatePassword: unavailable, signOut: unavailable }
    return {
      session,
      user: session?.user ?? null,
      profile,
      role: profile?.role ?? null,
      isAuthenticated: Boolean(session?.user && profile),
      isStaff: profile?.role === 'staff',
      isAdmin: profile?.role === 'admin',
      loading: initializing || profileStatus === 'loading',
      profileError: profileStatus === 'error',
      notice,
      setNotice,
      clearNotice: () => setNotice(null),
      refreshProfile: () => (userId ? loadProfile(userId) : Promise.resolve()),
      setProfile,

      signIn: (email, password) => supabase.auth.signInWithPassword({ email: email.trim(), password }),

      // Public sign-up always creates a 'customer' profile (database trigger);
      // nothing sent from here can choose the role.
      signUp: ({ fullName, email, password, next }) => {
        saveAuthIntent('signup', next)
        return supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { emailRedirectTo: redirectTo(), data: { full_name: fullName.trim() } },
        })
      },

      resendConfirmation: (email, next) => {
        saveAuthIntent('signup', next)
        return supabase.auth.resend({ type: 'signup', email: email.trim(), options: { emailRedirectTo: redirectTo() } })
      },

      requestPasswordReset: (email) => {
        saveAuthIntent('recovery')
        return supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: redirectTo() })
      },

      updatePassword: (password) => supabase.auth.updateUser({ password }),

      signOut: () => supabase.auth.signOut({ scope: 'local' }),

      ...auth,
    }
  }, [session, profile, initializing, profileStatus, notice, userId, loadProfile])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider')
  return ctx
}
