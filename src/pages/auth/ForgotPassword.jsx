import { useState } from 'react'
import { Link } from 'react-router-dom'
import AuthCard from '../../components/layout/AuthCard.jsx'
import FormField from '../../components/ui/FormField.jsx'
import Button from '../../components/ui/Button.jsx'
import Alert from '../../components/ui/Alert.jsx'
import { useAuth } from '../../context/AuthContext.jsx'
import { toUserMessage } from '../../lib/errors.js'
import { isValidEmail } from '../../utils/validation.js'

export default function ForgotPassword() {
  const { requestPasswordReset } = useAuth()
  const [email, setEmail] = useState('')
  const [error, setError] = useState(null)
  const [formError, setFormError] = useState(null)
  const [sent, setSent] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (submitting) return
    setFormError(null)
    if (!isValidEmail(email)) {
      setError('Enter a valid email address.')
      return
    }
    setError(null)
    setSubmitting(true)
    const { error: requestError } = await requestPasswordReset(email)
    setSubmitting(false)
    // Same message whether or not the email exists (no account enumeration).
    if (requestError && requestError.status !== 400) setFormError(toUserMessage(requestError))
    else setSent(true)
  }

  return (
    <AuthCard
      icon="lock_reset"
      title="Reset your password"
      subtitle="Enter your account email and we'll send you a reset link."
      footer={
        <Link to="/login" className="font-body-sm text-body-sm text-secondary font-bold hover:underline">
          Back to Sign In
        </Link>
      }
    >
      {sent ? (
        <Alert tone="success">
          If an account exists for {email.trim()}, you'll receive an email with a link to choose a new password. Open it on this
          device and browser.
        </Alert>
      ) : (
        <form noValidate onSubmit={handleSubmit} className="space-y-md">
          {formError && <Alert tone="error">{formError}</Alert>}
          <FormField
            label="Email"
            name="resetEmail"
            type="email"
            icon="mail"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={error}
          />
          <Button type="submit" variant="primary" className="w-full" disabled={submitting}>
            {submitting ? 'Sending…' : 'Send Reset Link'}
          </Button>
        </form>
      )}
    </AuthCard>
  )
}
