import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import AuthCard from '../../components/layout/AuthCard.jsx'
import FormField from '../../components/ui/FormField.jsx'
import Button from '../../components/ui/Button.jsx'
import Alert from '../../components/ui/Alert.jsx'
import { useAuth } from '../../context/AuthContext.jsx'
import { safeNext } from '../../lib/authRedirect.js'
import { toUserMessage } from '../../lib/errors.js'
import { validateSignIn, isValid } from '../../utils/validation.js'

export const homeForRole = (role) => (role === 'staff' || role === 'admin' ? '/staff' : '/account/bookings')

export default function Login() {
  const { signIn, resendConfirmation, user, profile, loading, notice, clearNotice } = useAuth()
  const [searchParams] = useSearchParams()
  const next = safeNext(searchParams.get('next'))
  const navigate = useNavigate()

  const [values, setValues] = useState({ email: '', password: '' })
  const [errors, setErrors] = useState({})
  const [formError, setFormError] = useState(null)
  const [info, setInfo] = useState(null)
  const [unconfirmed, setUnconfirmed] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  // Already signed in (or just signed in): continue to the requested page.
  useEffect(() => {
    if (!loading && user && profile) navigate(next || homeForRole(profile.role), { replace: true })
  }, [loading, user, profile, next, navigate])

  const update = (field) => (e) => setValues((v) => ({ ...v, [field]: e.target.value }))

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (submitting) return
    clearNotice()
    setFormError(null)
    setInfo(null)
    const validationErrors = validateSignIn(values)
    setErrors(validationErrors)
    if (!isValid(validationErrors)) return

    setSubmitting(true)
    const { error } = await signIn(values.email, values.password)
    setSubmitting(false)
    if (error) {
      const notConfirmed = error.code === 'email_not_confirmed' || /not confirmed/i.test(error.message)
      setUnconfirmed(notConfirmed)
      setFormError(
        notConfirmed
          ? 'Please confirm your email address first. Check your inbox for the confirmation link.'
          : error.code === 'invalid_credentials'
          ? 'Incorrect email or password.'
          : toUserMessage(error)
      )
    }
  }

  const handleResend = async () => {
    const { error } = await resendConfirmation(values.email, next)
    setFormError(null)
    setInfo(error ? toUserMessage(error) : 'If the account exists and is not confirmed yet, we sent a new confirmation email.')
  }

  return (
    <AuthCard
      icon="login"
      title="Welcome back"
      subtitle={next?.startsWith('/booking') ? 'Sign in to confirm your booking. Your details are saved.' : 'Sign in to manage your bookings.'}
      footer={
        <p className="font-body-sm text-body-sm text-on-surface-variant">
          New to TIKA?{' '}
          <Link to={`/signup${next ? `?next=${encodeURIComponent(next)}` : ''}`} className="text-secondary font-bold hover:underline">
            Create an account
          </Link>
        </p>
      }
    >
      <form noValidate onSubmit={handleSubmit} className="space-y-md">
        {notice && <Alert tone={notice.tone}>{notice.message}</Alert>}
        {formError && (
          <Alert
            tone="error"
            action={
              unconfirmed && (
                <button type="button" onClick={handleResend} className="font-label-bold text-label-bold underline whitespace-nowrap">
                  Resend email
                </button>
              )
            }
          >
            {formError}
          </Alert>
        )}
        {info && <Alert tone="success">{info}</Alert>}
        <FormField
          label="Email"
          name="loginEmail"
          type="email"
          icon="mail"
          required
          autoComplete="email"
          value={values.email}
          onChange={update('email')}
          error={errors.email}
        />
        <FormField
          label="Password"
          name="loginPassword"
          type="password"
          icon="lock"
          required
          autoComplete="current-password"
          value={values.password}
          onChange={update('password')}
          error={errors.password}
        />
        <div className="text-right">
          <Link to="/forgot-password" className="font-body-sm text-body-sm text-secondary hover:underline">
            Forgot your password?
          </Link>
        </div>
        <Button type="submit" variant="primary" className="w-full" disabled={submitting}>
          {submitting ? 'Signing in…' : 'Sign In'}
        </Button>
      </form>
    </AuthCard>
  )
}
