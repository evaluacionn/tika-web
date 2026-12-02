import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import BookingHeader from '../../components/layout/BookingHeader.jsx'
import ProgressSteps from '../../components/ui/ProgressSteps.jsx'
import FormField from '../../components/ui/FormField.jsx'
import SizeChipGroup from '../../components/ui/SizeChipGroup.jsx'
import Button from '../../components/ui/Button.jsx'
import Icon from '../../components/ui/Icon.jsx'
import LoadingState from '../../components/ui/LoadingState.jsx'
import { useBooking } from '../../context/BookingContext.jsx'
import { useAuth } from '../../context/AuthContext.jsx'
import { useBookingRules } from '../../hooks/useBookingRules.js'
import ActiveLimitAlert from '../../components/booking/ActiveLimitAlert.jsx'
import { useActiveBookingLimit } from '../../hooks/useActiveBookingLimit.js'
import { listMyPets } from '../../lib/api/account.js'
import { TEMPERAMENT_OPTIONS } from '../../data/petOptions.js'
import { MAX_PETS } from '../../data/bookingRules.js'
import { validatePetCustomerForm, isValid, PHONE_MAX_LENGTH, FIELD_LIMITS } from '../../utils/validation.js'

const NEW_PET = { id: null, name: '', breed: '', age: '', size: '', temperament: '', notes: '' }

export default function PetCustomerInfo() {
  const { booking, hasService, catalogLoading, setPet, setCustomer } = useBooking()
  const { user } = useAuth()
  const navigate = useNavigate()
  const activeLimit = useActiveBookingLimit()

  const [pet, setPetLocal] = useState(booking.pet)
  const [customer, setCustomerLocal] = useState(booking.customer)
  const [errors, setErrors] = useState({})
  const [savedPets, setSavedPets] = useState([])
  const { enforced } = useBookingRules()
  // private.max_pets_per_customer(): no new pet once the limit is reached.
  const petLimitReached = enforced && savedPets.length >= MAX_PETS
  const petLimitText = `You have ${MAX_PETS} saved pets, the most an account can have, so please choose one of them for this booking.`

  useEffect(() => {
    if (catalogLoading) return
    if (!hasService) navigate('/booking/service', { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasService, catalogLoading])

  // Signed-in customers can reuse a pet saved in their account.
  useEffect(() => {
    if (!user) {
      setSavedPets([])
      return
    }
    let active = true
    listMyPets(user.id)
      .then((pets) => active && setSavedPets(pets))
      .catch(() => active && setSavedPets([]))
    return () => {
      active = false
    }
  }, [user])

  // Keep the account email / profile data that BookingContext prefilled.
  useEffect(() => {
    setCustomerLocal((c) => ({
      name: c.name || booking.customer.name,
      phone: c.phone || booking.customer.phone,
      email: user ? booking.customer.email : c.email || booking.customer.email,
    }))
  }, [booking.customer, user])

  const updatePet = (field) => (e) => setPetLocal((p) => ({ ...p, [field]: e.target.value }))
  const updateCustomer = (field) => (e) => setCustomerLocal((c) => ({ ...c, [field]: e.target.value }))

  const handleContinue = () => {
    if (activeLimit.reached) return
    const validationErrors = validatePetCustomerForm({ pet, customer })
    if (petLimitReached && !pet.id) validationErrors.savedPets = petLimitText
    setErrors(validationErrors)
    if (!isValid(validationErrors)) return

    setPet(pet)
    setCustomer(customer)
    navigate('/booking/schedule')
  }

  if (catalogLoading) return <LoadingState fullPage />
  if (!hasService) return null

  return (
    <div className="min-h-screen flex flex-col bg-background text-on-background">
      <BookingHeader showBack />
      <main className="flex-grow w-full max-w-[800px] mx-auto px-margin-mobile md:px-margin-desktop py-xl">
        <ProgressSteps currentStep={2} />
        {activeLimit.reached && <ActiveLimitAlert className="mb-lg" />}

        <form
          noValidate
          className="space-y-xl bg-surface-container-lowest ambient-shadow rounded-xl p-md md:p-lg border border-surface-variant"
          onSubmit={(e) => {
            e.preventDefault()
            handleContinue()
          }}
        >
          <section className="space-y-md">
            <div className="flex items-center gap-sm border-b border-surface-variant pb-xs">
              <Icon name="pets" filled className="text-primary text-[28px]" />
              <h2 className="font-headline-md text-headline-md text-primary">Pet Information</h2>
            </div>

            {savedPets.length > 0 && (
              <div className="space-y-xs">
                <span className="block font-body-sm text-body-sm text-on-surface-variant" id="savedPets-label">
                  Your pets
                </span>
                <div role="radiogroup" aria-labelledby="savedPets-label" className="flex flex-wrap gap-xs">
                  {savedPets.map((saved) => {
                    const selected = pet.id === saved.id
                    return (
                      <button
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        key={saved.id}
                        onClick={() => setPetLocal(saved)}
                        className={`rounded-full px-md py-xs font-body-md text-body-md border transition-colors flex items-center gap-xs ${
                          selected
                            ? 'bg-tertiary text-on-tertiary border-tertiary'
                            : 'bg-surface-container-low text-on-surface border-outline-variant hover:bg-surface-variant'
                        }`}
                      >
                        <Icon name="pets" className="text-[18px]" />
                        {saved.name}
                      </button>
                    )
                  })}
                  <button
                    type="button"
                    role="radio"
                    aria-checked={!pet.id}
                    disabled={petLimitReached && Boolean(pet.id)}
                    aria-describedby={petLimitReached ? 'savedPets-limit' : undefined}
                    onClick={() => setPetLocal(NEW_PET)}
                    className={`rounded-full px-md py-xs font-body-md text-body-md border transition-colors flex items-center gap-xs disabled:opacity-50 disabled:cursor-not-allowed ${
                      !pet.id
                        ? 'bg-tertiary text-on-tertiary border-tertiary'
                        : 'bg-surface-container-low text-on-surface border-outline-variant hover:bg-surface-variant'
                    }`}
                  >
                    <Icon name="add" className="text-[18px]" />
                    New pet
                  </button>
                </div>
                {petLimitReached && !errors.savedPets && (
                  <p id="savedPets-limit" className="font-body-sm text-body-sm text-on-surface-variant">
                    {petLimitText}
                  </p>
                )}
                {errors.savedPets && (
                  <p id="savedPets-limit" role="alert" className="font-body-sm text-body-sm text-error">
                    {errors.savedPets}
                  </p>
                )}
                {pet.id && (
                  <p className="font-body-sm text-body-sm text-on-surface-variant">
                    Changes below will also update this pet&apos;s profile.
                  </p>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter">
              <FormField
                label="Pet Name"
                name="petName"
                required
                placeholder="e.g. Max"
                maxLength={FIELD_LIMITS.petName}
                value={pet.name}
                onChange={updatePet('name')}
                error={errors.petName}
              />
              <FormField
                label="Breed"
                name="petBreed"
                placeholder="e.g. Golden Retriever"
                maxLength={FIELD_LIMITS.petBreed}
                value={pet.breed}
                onChange={updatePet('breed')}
                error={errors.petBreed}
              />
              <FormField
                label="Age (Years)"
                name="petAge"
                type="number"
                placeholder="e.g. 3"
                min={0}
                max={30}
                step={0.1}
                value={pet.age}
                onChange={updatePet('age')}
                error={errors.petAge}
              />
              <FormField
                label="Temperament"
                name="petTemperament"
                type="select"
                placeholder="Select temperament"
                options={TEMPERAMENT_OPTIONS}
                value={pet.temperament}
                onChange={updatePet('temperament')}
              />
              <div className="md:col-span-2">
                <SizeChipGroup value={pet.size} onChange={(size) => setPetLocal((p) => ({ ...p, size }))} error={errors.petSize} />
              </div>
              <div className="md:col-span-2">
                <FormField
                  label="Allergies / Special Needs (Optional)"
                  name="petNotes"
                  type="textarea"
                  placeholder="Indicate any skin conditions, product allergies, or sensitive areas..."
                  maxLength={FIELD_LIMITS.petNotes}
                  value={pet.notes}
                  onChange={updatePet('notes')}
                  error={errors.petNotes}
                />
              </div>
            </div>
          </section>

          <section className="space-y-md">
            <div className="flex items-center gap-sm border-b border-surface-variant pb-xs">
              <Icon name="person" filled className="text-primary text-[28px]" />
              <h2 className="font-headline-md text-headline-md text-primary">Customer Information</h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter">
              <div className="md:col-span-2">
                <FormField
                  label="Full Name"
                  name="ownerName"
                  required
                  autoComplete="name"
                  placeholder="Your first and last name"
                  maxLength={FIELD_LIMITS.customerName}
                  value={customer.name}
                  onChange={updateCustomer('name')}
                  error={errors.customerName}
                />
              </div>
              <FormField
                label="Phone"
                name="ownerPhone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                maxLength={PHONE_MAX_LENGTH}
                required
                icon="call"
                placeholder="+1 123 456 7890"
                value={customer.phone}
                onChange={updateCustomer('phone')}
                error={errors.customerPhone}
              />
              <FormField
                label="Email"
                name="ownerEmail"
                type="email"
                autoComplete="email"
                required
                icon="mail"
                placeholder="email@example.com"
                readOnly={Boolean(user)}
                hint={user ? 'Linked to your TIKA account.' : 'You will sign in or create an account before confirming.'}
                value={customer.email}
                onChange={updateCustomer('email')}
                error={errors.customerEmail}
              />
            </div>
          </section>

          <div className="flex flex-col-reverse md:flex-row justify-between items-center gap-md pt-lg border-t border-surface-variant">
            <Button type="button" variant="outline" className="w-full md:w-auto" onClick={() => navigate(-1)}>
              <Icon name="arrow_back" />
              Back
            </Button>
            <Button
              type="submit"
              variant="primary"
              className="w-full md:w-auto"
              disabled={activeLimit.reached}
              aria-describedby={activeLimit.reached ? 'activeLimitAlert' : undefined}
            >
              Next: Date &amp; Location
              <Icon name="arrow_forward" />
            </Button>
          </div>
        </form>
      </main>
    </div>
  )
}
