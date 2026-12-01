import { useCallback, useEffect, useState } from 'react'
import AdminLayout from '../../components/layout/AdminLayout.jsx'
import FormField from '../../components/ui/FormField.jsx'
import Button from '../../components/ui/Button.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Alert from '../../components/ui/Alert.jsx'
import LoadingState from '../../components/ui/LoadingState.jsx'
import { useServices } from '../../context/ServicesContext.jsx'
import { createService, deleteService, fetchAllServices, updateService } from '../../lib/api/catalog.js'
import { toUserMessage } from '../../lib/errors.js'
import { formatPrice } from '../../lib/format.js'
import { validateServiceForm, isValid } from '../../utils/validation.js'

const EMPTY_FORM = {
  slug: '',
  name: '',
  tagline: '',
  price: '',
  durationMinutes: '',
  durationLabel: '',
  durationShort: '',
  badge: '',
  features: '',
  sortOrder: '0',
  isActive: true,
}

const toForm = (s) => ({
  slug: s.slug,
  name: s.name,
  tagline: s.tagline ?? '',
  price: String(s.price),
  durationMinutes: String(s.durationMinutes),
  durationLabel: s.duration ?? '',
  durationShort: s.durationShort ?? '',
  badge: s.badge ?? '',
  features: (s.features ?? []).join('\n'),
  sortOrder: String(s.sortOrder ?? 0),
  isActive: s.isActive,
})

// Only the columns admins are granted on public.services.
const toRow = (f) => ({
  slug: f.slug.trim(),
  name: f.name.trim(),
  tagline: f.tagline.trim(),
  price: Number(f.price),
  duration_minutes: Number(f.durationMinutes),
  duration_label: f.durationLabel.trim(),
  duration_short: f.durationShort.trim(),
  badge: f.badge.trim() || null,
  features: f.features.split('\n').map((x) => x.trim()).filter(Boolean),
  sort_order: Number(f.sortOrder),
  is_active: f.isActive,
})

export default function AdminServices() {
  const { reload: reloadCatalog } = useServices()
  const [services, setServices] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [message, setMessage] = useState(null)
  const [editing, setEditing] = useState(null) // service dbId | 'new' | null

  const load = useCallback(async () => {
    setError(null)
    try {
      setServices(await fetchAllServices())
    } catch (err) {
      setError(toUserMessage(err, 'We could not load services.'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const afterChange = async (text) => {
    setEditing(null)
    setMessage(text)
    await Promise.all([load(), reloadCatalog()])
  }

  const toggleActive = async (service) => {
    setMessage(null)
    setError(null)
    try {
      await updateService(service.dbId, { is_active: !service.isActive })
      await afterChange(`${service.name} is now ${service.isActive ? 'inactive' : 'active'}.`)
    } catch (err) {
      setError(toUserMessage(err))
    }
  }

  const remove = async (service) => {
    setMessage(null)
    setError(null)
    try {
      await deleteService(service.dbId)
      await afterChange(`${service.name} was deleted.`)
    } catch (err) {
      setError(toUserMessage(err))
    }
  }

  return (
    <AdminLayout
      title="Services"
      subtitle="Prices and durations here are the ones used for new bookings. Existing bookings keep their price."
      actions={
        editing !== 'new' && (
          <Button variant="primary" className="py-3" onClick={() => setEditing('new')}>
            <Icon name="add" /> New Service
          </Button>
        )
      }
    >
      {message && <Alert tone="success" className="mb-md">{message}</Alert>}
      {error && <Alert tone="error" className="mb-md">{error}</Alert>}

      {editing === 'new' && (
        <div className="bg-surface-container-lowest rounded-xl shadow-soft p-md mb-md">
          <h2 className="font-headline-sm text-headline-sm text-primary mb-md">New service</h2>
          <ServiceForm
            initial={EMPTY_FORM}
            submitLabel="Create Service"
            onSave={async (form) => {
              await createService(toRow(form))
              await afterChange(`${form.name.trim()} was created.`)
            }}
            onCancel={() => setEditing(null)}
          />
        </div>
      )}

      {loading ? (
        <LoadingState label="Loading services…" />
      ) : (
        <ul className="grid grid-cols-1 lg:grid-cols-2 gap-gutter">
          {services.map((service) => (
            <li key={service.dbId} className="bg-surface-container-lowest rounded-xl shadow-soft p-md">
              {editing === service.dbId ? (
                <ServiceForm
                  initial={toForm(service)}
                  onSave={async (form) => {
                    await updateService(service.dbId, toRow(form))
                    await afterChange(`${form.name.trim()} was updated.`)
                  }}
                  onCancel={() => setEditing(null)}
                />
              ) : (
                <div className="space-y-sm">
                  <div className="flex justify-between items-start gap-sm">
                    <div>
                      <h2 className="font-headline-sm text-headline-sm text-on-surface">{service.name}</h2>
                      <p className="font-body-sm text-body-sm text-on-surface-variant">
                        {service.slug} · {service.durationMinutes} min · order {service.sortOrder}
                      </p>
                    </div>
                    <span
                      className={`font-label-bold text-label-bold px-sm py-xs rounded-full ${
                        service.isActive ? 'bg-primary-container text-on-primary-container' : 'bg-surface-variant text-on-surface-variant'
                      }`}
                    >
                      {service.isActive ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                  <p className="font-headline-sm text-headline-sm text-primary">{formatPrice(service.price)}</p>
                  <p className="font-body-sm text-body-sm text-on-surface-variant">{service.tagline}</p>
                  <div className="flex flex-wrap gap-sm pt-sm border-t border-surface-variant">
                    <Button variant="outline" className="py-2" onClick={() => setEditing(service.dbId)}>
                      <Icon name="edit" /> Edit
                    </Button>
                    <Button variant="outline" className="py-2" onClick={() => toggleActive(service)}>
                      <Icon name={service.isActive ? 'visibility_off' : 'visibility'} />
                      {service.isActive ? 'Deactivate' : 'Activate'}
                    </Button>
                    <DeleteButton service={service} onConfirm={() => remove(service)} />
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </AdminLayout>
  )
}

function DeleteButton({ service, onConfirm }) {
  const [confirming, setConfirming] = useState(false)
  if (!confirming) {
    return (
      <Button variant="ghost" className="py-2 hover:text-error" onClick={() => setConfirming(true)}>
        <Icon name="delete" /> Delete
      </Button>
    )
  }
  return (
    <div className="w-full bg-surface p-sm rounded-lg border border-surface-variant space-y-xs">
      <p className="font-body-sm text-body-sm text-on-surface">
        Delete {service.name} permanently? Services that were ever booked can&apos;t be deleted — deactivate them instead.
      </p>
      <div className="flex justify-end gap-xs">
        <Button variant="ghost" className="py-2" onClick={() => setConfirming(false)}>
          Keep
        </Button>
        <Button variant="primary" className="py-2" onClick={onConfirm}>
          Delete
        </Button>
      </div>
    </div>
  )
}

function ServiceForm({ initial, submitLabel = 'Save Changes', onSave, onCancel }) {
  const [form, setForm] = useState(initial)
  const [errors, setErrors] = useState({})
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const key = initial.slug || 'new'
  const update = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }))

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (saving) return
    const validationErrors = validateServiceForm(form)
    setErrors(validationErrors)
    if (!isValid(validationErrors)) return
    setSaving(true)
    setError(null)
    try {
      await onSave(form)
    } catch (err) {
      setError(toUserMessage(err))
      setSaving(false)
    }
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="space-y-md">
      {error && <Alert tone="error">{error}</Alert>}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter">
        <FormField label="Name" name={`svcName-${key}`} required maxLength={80} value={form.name} onChange={update('name')} error={errors.name} />
        <FormField
          label="Slug"
          name={`svcSlug-${key}`}
          required
          hint="Used in links and bookings, e.g. full-grooming."
          value={form.slug}
          onChange={update('slug')}
          error={errors.slug}
        />
        <FormField
          label="Price (USD)"
          name={`svcPrice-${key}`}
          type="number"
          required
          min={0.01}
          max={10000}
          step={0.01}
          value={form.price}
          onChange={update('price')}
          error={errors.price}
        />
        <FormField
          label="Duration (minutes)"
          name={`svcMinutes-${key}`}
          type="number"
          required
          min={15}
          max={480}
          step={15}
          hint="Used to check schedule conflicts."
          value={form.durationMinutes}
          onChange={update('durationMinutes')}
          error={errors.durationMinutes}
        />
        <FormField label="Duration label" name={`svcDurLabel-${key}`} placeholder="Approx. 1 hour" maxLength={40} value={form.durationLabel} onChange={update('durationLabel')} error={errors.durationLabel} />
        <FormField label="Short duration" name={`svcDurShort-${key}`} placeholder="1h" maxLength={20} value={form.durationShort} onChange={update('durationShort')} error={errors.durationShort} />
        <FormField label="Badge (Optional)" name={`svcBadge-${key}`} placeholder="Most Popular" maxLength={40} value={form.badge} onChange={update('badge')} error={errors.badge} />
        <FormField label="Sort order" name={`svcOrder-${key}`} type="number" step={1} value={form.sortOrder} onChange={update('sortOrder')} error={errors.sortOrder} />
        <div className="md:col-span-2">
          <FormField label="Tagline" name={`svcTagline-${key}`} maxLength={200} value={form.tagline} onChange={update('tagline')} error={errors.tagline} />
        </div>
        <div className="md:col-span-2">
          <FormField
            label="Features (one per line)"
            name={`svcFeatures-${key}`}
            type="textarea"
            rows={4}
            value={form.features}
            onChange={update('features')}
            error={errors.features}
          />
        </div>
        <label className="md:col-span-2 flex items-center gap-sm font-body-md text-body-md text-on-surface">
          <input
            type="checkbox"
            checked={form.isActive}
            onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))}
            className="w-5 h-5 accent-primary"
          />
          Active (visible to customers and bookable)
        </label>
      </div>
      <div className="flex gap-sm justify-end">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" className="py-3" disabled={saving}>
          {saving ? 'Saving…' : submitLabel}
        </Button>
      </div>
    </form>
  )
}
