import { useState } from 'react'
import FormField from '../ui/FormField.jsx'
import SizeChipGroup from '../ui/SizeChipGroup.jsx'
import Button from '../ui/Button.jsx'
import Alert from '../ui/Alert.jsx'
import { TEMPERAMENT_OPTIONS } from '../../data/petOptions.js'
import { toUserMessage } from '../../lib/errors.js'
import { validatePetFields, isValid, FIELD_LIMITS } from '../../utils/validation.js'

const EMPTY_PET = { name: '', breed: '', age: '', size: '', temperament: '', notes: '' }

/** Create / edit a pet. `onSave(values)` performs the API call. */
export default function PetForm({ initial = EMPTY_PET, submitLabel = 'Save Pet', onSave, onCancel }) {
  const [pet, setPet] = useState({ ...EMPTY_PET, ...initial })
  const [errors, setErrors] = useState({})
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const key = initial.id ?? 'new'
  const update = (field) => (e) => setPet((p) => ({ ...p, [field]: e.target.value }))

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (saving) return
    const validationErrors = validatePetFields(pet)
    setErrors(validationErrors)
    if (!isValid(validationErrors)) return
    setSaving(true)
    setError(null)
    try {
      await onSave(pet)
    } catch (err) {
      setError(toUserMessage(err))
      setSaving(false)
    }
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="space-y-md">
      {error && <Alert tone="error">{error}</Alert>}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter">
        <FormField label="Pet Name" name={`petName-${key}`} required maxLength={FIELD_LIMITS.petName} value={pet.name} onChange={update('name')} error={errors.petName} />
        <FormField label="Breed" name={`petBreed-${key}`} maxLength={FIELD_LIMITS.petBreed} value={pet.breed} onChange={update('breed')} error={errors.petBreed} />
        <FormField
          label="Age (Years)"
          name={`petAge-${key}`}
          type="number"
          min={0}
          max={30}
          step={0.1}
          value={pet.age}
          onChange={update('age')}
          error={errors.petAge}
        />
        <FormField
          label="Temperament"
          name={`petTemperament-${key}`}
          type="select"
          placeholder="Select temperament"
          options={TEMPERAMENT_OPTIONS}
          value={pet.temperament}
          onChange={update('temperament')}
        />
        <div className="md:col-span-2">
          <SizeChipGroup value={pet.size} onChange={(size) => setPet((p) => ({ ...p, size }))} error={errors.petSize} />
        </div>
        <div className="md:col-span-2">
          <FormField
            label="Allergies / Special Needs (Optional)"
            name={`petNotes-${key}`}
            type="textarea"
            maxLength={FIELD_LIMITS.petNotes}
            value={pet.notes}
            onChange={update('notes')}
            error={errors.petNotes}
          />
        </div>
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
