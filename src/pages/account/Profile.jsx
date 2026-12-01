import { useState } from 'react'
import { Link } from 'react-router-dom'
import AccountLayout from '../../components/layout/AccountLayout.jsx'
import FormField from '../../components/ui/FormField.jsx'
import Button from '../../components/ui/Button.jsx'
import Alert from '../../components/ui/Alert.jsx'
import { useAuth } from '../../context/AuthContext.jsx'
import { updateMyProfile } from '../../lib/api/account.js'
import { toUserMessage } from '../../lib/errors.js'
import { validateCustomerFields, isValid, PHONE_MAX_LENGTH, FIELD_LIMITS } from '../../utils/validation.js'

const ROLE_LABELS = { customer: 'Customer', staff: 'Staff', admin: 'Administrator' }

export default function Profile() {
  const { user, profile, setProfile } = useAuth()
  const [values, setValues] = useState({ name: profile.full_name, phone: profile.phone ?? '' })
  const [errors, setErrors] = useState({})
  const [error, setError] = useState(null)
  const [message, setMessage] = useState(null)
  const [saving, setSaving] = useState(false)
  const update = (field) => (e) => setValues((v) => ({ ...v, [field]: e.target.value }))

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (saving) return
    setMessage(null)
    const validationErrors = validateCustomerFields({ ...values, email: profile.email })
    setErrors(validationErrors)
    if (!isValid(validationErrors)) return
    setSaving(true)
    setError(null)
    try {
      setProfile(await updateMyProfile(user.id, { fullName: values.name, phone: values.phone }))
      setMessage('Your profile was updated.')
    } catch (err) {
      setError(toUserMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <AccountLayout>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-lg">
        <form noValidate onSubmit={handleSubmit} className="lg:col-span-7 bg-surface-container-lowest rounded-xl shadow-soft p-md space-y-md">
          <h2 className="font-headline-sm text-headline-sm text-primary">Contact details</h2>
          {message && <Alert tone="success">{message}</Alert>}
          {error && <Alert tone="error">{error}</Alert>}
          <FormField
            label="Full Name"
            name="profileName"
            required
            autoComplete="name"
            maxLength={FIELD_LIMITS.customerName}
            value={values.name}
            onChange={update('name')}
            error={errors.customerName}
          />
          <FormField
            label="Phone"
            name="profilePhone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            icon="call"
            required
            maxLength={PHONE_MAX_LENGTH}
            value={values.phone}
            onChange={update('phone')}
            error={errors.customerPhone}
          />
          <FormField label="Email" name="profileEmail" type="email" icon="mail" readOnly value={profile.email ?? ''} hint="Your sign-in email." />
          <div className="flex justify-end">
            <Button type="submit" variant="primary" className="py-3" disabled={saving}>
              {saving ? 'Saving…' : 'Save Changes'}
            </Button>
          </div>
        </form>

        <aside className="lg:col-span-5 bg-surface-container-lowest rounded-xl shadow-soft p-md space-y-sm h-fit">
          <h2 className="font-headline-sm text-headline-sm text-primary">Account</h2>
          <p className="font-body-md text-body-md text-on-surface-variant">Account type: {ROLE_LABELS[profile.role] ?? profile.role}</p>
          <Link to="/reset-password" className="inline-block font-label-bold text-label-bold text-secondary hover:underline">
            Change password
          </Link>
        </aside>
      </div>
    </AccountLayout>
  )
}
