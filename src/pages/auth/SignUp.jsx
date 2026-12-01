import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import AuthCard from '../../components/layout/AuthCard.jsx'
import FormField from '../../components/ui/FormField.jsx'
import Button from '../../components/ui/Button.jsx'
import Alert from '../../components/ui/Alert.jsx'
import { useAuth } from '../../context/AuthContext.jsx'
import { useBooking } from '../../context/BookingContext.jsx'
import { safeNext } from '../../lib/authRedirect.js'
import { toUserMessage } from '../../lib/errors.js'
import { validateSignUp, isValid, FIELD_LIMITS, PASSWORD_MIN_LENGTH } from '../../utils/validation.js'
import { homeForRole } from './Login.jsx'

export default function SignUp() {
  const { signUp, resendConfirmation, user, profile, loading } = useAuth()
  const { booking } = useBooking()
  const [searchParams] = useSearchParams()
  const next = safeNext(searchParams.get('next'))
  const navigate = useNavigate()

  // Prefilled from the booking draft when the visitor comes from the booking flow.
  const [values, setValues] = useState({
    fullName: booking.customer.name,
    email: booking.customer.email,
    password: '',
    confirmPassword: '',
  })
  const [errors, setErrors] = useState({})
  const [formError, setFormError] = useState(null)
  const [sentTo, setSentTo] = useState(null)
  const [info, setInfo] = useState(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!loading && user && profile) navigate(next || homeForRole(profile.role), { replace: true })
  }, [loading, user, profile, next, navigate])

  const update = (field) => (e) => setValues((v) => ({ ...v, [field]: e.target.value }))

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (submitting) return
    setFormError(null)
    const validationErrors = validateSignUp(values)
    setErrors(validationErrors)
    if (!isValid(validationErrors)) return

    setSubmitting(true)
    const { data, error } = await signUp({ ...values, next })
    setSubmitting(false)
    if (error) {
      setFormError(toUserMessage(error))
      return
    }
    // With "Confirm email" disabled Supabase returns a session right away and
    // the effect above continues; otherwise the user must confirm first.
    if (!data.session) setSentTo(values.email.trim())
  }

  const handleResend = async () => {
    const { error } = await resendConfirmation(sentTo, next)
    setInfo(error ? toUserMessage(error) : 'We sent the confirmation email again.')
  }

  if (sentTo) {
    return (
      <AuthCard icon="mark_email_unread" title="Check your email" subtitle={`We sent a confirmation link to ${sentTo}.`}>
        <div className="space-y-md">
          <Alert tone="info">
            Open the link on this device and browser to continue automatically
            {next?.startsWith('/booking') ? ' with your booking' : ''}. If you open it somewhere else, your email will still be
            confirmed and you can sign in here.
          </Alert>
          {info && <Alert tone="success">{info}</Alert>}
          <div className="flex flex-col sm:flex-row gap-sm">
            <Button type="button" variant="outline" className="flex-1" onClick={handleResend}>
              Resend email
            </Button>
            <Button as={Link} to={`/login${next ? `?next=${encodeURIComponent(next)}` : ''}`} variant="primary" className="flex-1">
              Go to Sign In
            </Button>
          </div>
        </div>
      </AuthCard>
    )
  }

  return (
    <AuthCard
      icon="person_add"
      title="Create your account"
      subtitle="Book appointments, manage your pets and follow your visits."
      footer={
        <p className="font-body-sm text-body-sm text-on-surface-variant">
          Already have an account?{' '}
          <Link to={`/login${next ? `?next=${encodeURIComponent(next)}` : ''}`} className="text-secondary font-bold hover:underline">
            Sign in
          </Link>
        </p>
      }
    >
      <form noValidate onSubmit={handleSubmit} className="space-y-md">
        {formError && <Alert tone="error">{formError}</Alert>}
        <FormField
          label="Full Name"
          name="signupName"
          required
          autoComplete="name"
          maxLength={FIELD_LIMITS.customerName}
          value={values.fullName}
          onChange={update('fullName')}
          error={errors.fullName}
        />
        <FormField
          label="Email"
          name="signupEmail"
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
          name="signupPassword"
          type="password"
          icon="lock"
          required
          autoComplete="new-password"
          hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}
          value={values.password}
          onChange={update('password')}
          error={errors.password}
        />
        <FormField
          label="Confirm Password"
          name="signupConfirmPassword"
          type="password"
          icon="lock"
          required
          autoComplete="new-password"
          value={values.confirmPassword}
          onChange={update('confirmPassword')}
          error={errors.confirmPassword}
        />
        <Button type="submit" variant="primary" className="w-full" disabled={submitting}>
          {submitting ? 'Creating account…' : 'Create Account'}
        </Button>
      </form>
    </AuthCard>
  )
}
