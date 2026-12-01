import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import AuthCard from '../../components/layout/AuthCard.jsx'
import FormField from '../../components/ui/FormField.jsx'
import Button from '../../components/ui/Button.jsx'
import Alert from '../../components/ui/Alert.jsx'
import LoadingState from '../../components/ui/LoadingState.jsx'
import { useAuth } from '../../context/AuthContext.jsx'
import { toUserMessage } from '../../lib/errors.js'
import { validateNewPassword, isValid, PASSWORD_MIN_LENGTH } from '../../utils/validation.js'
import { homeForRole } from './Login.jsx'

/**
 * Reached from the password-recovery email (processAuthRedirect sends the
 * user here with a temporary session) or from the Profile page.
 */
export default function ResetPassword() {
  const { user, profile, loading, updatePassword, setNotice } = useAuth()
  const navigate = useNavigate()
  const [values, setValues] = useState({ password: '', confirmPassword: '' })
  const [errors, setErrors] = useState({})
  const [formError, setFormError] = useState(null)
  const [submitting, setSubmitting] = useState(false)

  if (loading) return <LoadingState fullPage />

  if (!user) {
    return (
      <AuthCard icon="link_off" title="Link expired" subtitle="This password reset link is invalid or has expired.">
        <Button as={Link} to="/forgot-password" variant="primary" className="w-full">
          Request a New Link
        </Button>
      </AuthCard>
    )
  }

  const update = (field) => (e) => setValues((v) => ({ ...v, [field]: e.target.value }))

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (submitting) return
    setFormError(null)
    const validationErrors = validateNewPassword(values)
    setErrors(validationErrors)
    if (!isValid(validationErrors)) return

    setSubmitting(true)
    const { error } = await updatePassword(values.password)
    setSubmitting(false)
    if (error) {
      setFormError(toUserMessage(error))
      return
    }
    setNotice({ tone: 'success', message: 'Your password has been updated.' })
    navigate(homeForRole(profile?.role), { replace: true })
  }

  return (
    <AuthCard icon="lock_reset" title="Choose a new password" subtitle={user.email}>
      <form noValidate onSubmit={handleSubmit} className="space-y-md">
        {formError && <Alert tone="error">{formError}</Alert>}
        <FormField
          label="New Password"
          name="newPassword"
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
          label="Confirm New Password"
          name="confirmNewPassword"
          type="password"
          icon="lock"
          required
          autoComplete="new-password"
          value={values.confirmPassword}
          onChange={update('confirmPassword')}
          error={errors.confirmPassword}
        />
        <Button type="submit" variant="primary" className="w-full" disabled={submitting}>
          {submitting ? 'Saving…' : 'Update Password'}
        </Button>
      </form>
    </AuthCard>
  )
}
