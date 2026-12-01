// Values match the pet_size / pet_temperament enums in the database.
export const PET_SIZES = [
  { value: 'small', label: 'Small', hint: '< 20 lbs' },
  { value: 'medium', label: 'Medium', hint: '21-50 lbs' },
  { value: 'large', label: 'Large', hint: '51-90 lbs' },
  { value: 'giant', label: 'Giant', hint: '90+ lbs' },
]

export const TEMPERAMENT_OPTIONS = [
  { value: 'calm', label: 'Calm / Docile' },
  { value: 'nervous', label: 'Nervous / Anxious' },
  { value: 'active', label: 'Very Active / Playful' },
  { value: 'reactive', label: 'Reactive / Cautious' },
]

export const sizeLabel = (value) => PET_SIZES.find((s) => s.value === value)?.label ?? value ?? '—'
export const temperamentLabel = (value) => TEMPERAMENT_OPTIONS.find((t) => t.value === value)?.label ?? null
