import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import BookingHeader from '../../components/layout/BookingHeader.jsx'
import ProgressSteps from '../../components/ui/ProgressSteps.jsx'
import Button from '../../components/ui/Button.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Alert from '../../components/ui/Alert.jsx'
import LoadingState from '../../components/ui/LoadingState.jsx'
import { useBooking } from '../../context/BookingContext.jsx'
import { useAuth } from '../../context/AuthContext.jsx'
import { useBookingRules } from '../../hooks/useBookingRules.js'
import ActiveLimitAlert from '../../components/booking/ActiveLimitAlert.jsx'
import { useActiveBookingLimit } from '../../hooks/useActiveBookingLimit.js'
import { createPet, listMyPets, updateMyProfile, updatePet } from '../../lib/api/account.js'
import { createBooking } from '../../lib/api/bookings.js'
import { classifyBookingError, toUserMessage } from '../../lib/errors.js'
import { MAX_PETS, earliestNewBookingStart } from '../../data/bookingRules.js'
import { formatAddress, formatPrice } from '../../lib/format.js'
import { sizeLabel } from '../../data/petOptions.js'
import { validateDateLocationForm, validatePetCustomerForm, isValid } from '../../utils/validation.js'

const REVIEW_ROUTE = '/booking/review'

function SummaryCard({ icon, title, editTo, children }) {
  const navigate = useNavigate()
  return (
    <div className="bg-surface-container-lowest rounded-xl p-md shadow-sm border border-outline-variant/30 flex flex-col h-full">
      <div className="flex justify-between items-start mb-sm">
        <div className="flex items-center gap-sm text-primary">
          <Icon name={icon} filled />
          <h2 className="font-headline-sm text-headline-sm">{title}</h2>
        </div>
        <button
          type="button"
          aria-label={`Edit ${title}`}
          className="text-secondary hover:text-secondary-container transition-colors p-xs"
          onClick={() => navigate(editTo)}
        >
          <Icon name="edit" className="text-[20px]" />
        </button>
      </div>
      <div className="mt-auto">{children}</div>
    </div>
  )
}

function AlertLink({ to, children }) {
  return (
    <Link to={to} className="font-label-bold text-label-bold underline whitespace-nowrap">
      {children}
    </Link>
  )
}

// Next step offered next to a booking error.
function errorAction(kind) {
  switch (kind) {
    case 'lead_time':
    case 'slot_taken':
      return <AlertLink to="/booking/schedule">Change time</AlertLink>
    case 'active_limit':
      return <AlertLink to="/account/bookings">My Bookings</AlertLink>
    case 'pet_limit':
      return <AlertLink to="/booking/pet-info">Choose a pet</AlertLink>
    default:
      return null
  }
}

export default function ReviewConfirm() {
  const { booking, service, hasService, hasPetAndCustomer, hasSchedule, catalogLoading, setPet, saveHandoff, resetBooking } =
    useBooking()
  const { user, profile, isAuthenticated, isAdmin, loading: authLoading, setProfile } = useAuth()
  const { enforced } = useBookingRules()
  const navigate = useNavigate()

  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(null)
  const [errorKind, setErrorKind] = useState(null)
  // Limits known before submitting (only checked when the database enforces them).
  const activeLimit = useActiveBookingLimit()
  const [savedPetCount, setSavedPetCount] = useState(null)
  // Synchronous guard against double clicks before React re-renders.
  const submittingRef = useRef(false)

  useEffect(() => {
    if (catalogLoading) return
    if (!hasService) navigate('/booking/service', { replace: true })
    else if (!hasPetAndCustomer) navigate('/booking/pet-info', { replace: true })
    else if (!hasSchedule) navigate('/booking/schedule', { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasService, hasPetAndCustomer, hasSchedule, catalogLoading])

  const userId = user?.id
  const needsNewPet = !booking.pet.id
  useEffect(() => {
    setSavedPetCount(null)
    if (!enforced || !isAuthenticated || !userId || !needsNewPet) return undefined
    let active = true
    // Advisory: if this fails, the database still applies the limit on submit.
    listMyPets(userId)
      .then((pets) => active && setSavedPetCount(pets.length))
      .catch(() => {})
    return () => {
      active = false
    }
  }, [enforced, isAuthenticated, userId, needsNewPet])

  if (catalogLoading) return <LoadingState fullPage />
  if (!hasService || !hasPetAndCustomer || !hasSchedule) return null

  const activeLimitReached = activeLimit.reached
  const petLimitReached = needsNewPet && savedPetCount != null && savedPetCount >= MAX_PETS
  const blocked = activeLimitReached || petLimitReached

  const { pet, customer, location, schedule } = booking

  const goToAuth = (path) => {
    saveHandoff() // keeps the draft if the user continues from the confirmation email in another tab
    navigate(`${path}?next=${encodeURIComponent(REVIEW_ROUTE)}`)
  }

  const handleConfirm = async () => {
    if (submittingRef.current || blocked) return

    const scheduleOptions = { earliestMs: enforced ? earliestNewBookingStart({ isAdmin }) : undefined }
    const validationErrors = {
      ...validatePetCustomerForm({ pet, customer }),
      ...validateDateLocationForm({ location, schedule }, scheduleOptions),
    }
    if (!isValid(validationErrors)) {
      const tooSoon = validationErrors.date || validationErrors.time
      setErrorKind(tooSoon && !validationErrors.address && !validationErrors.zip ? 'lead_time' : null)
      setError(tooSoon || 'Some details need your attention. Please review the previous steps.')
      return
    }

    submittingRef.current = true
    setSubmitting(true)
    setError(null)
    setErrorKind(null)
    try {
      // 1. Contact details live on the profile (only name/phone are writable).
      const fullName = customer.name.trim()
      const phone = customer.phone.trim()
      if (profile.full_name !== fullName || (profile.phone ?? '') !== phone) {
        setProfile(await updateMyProfile(user.id, { fullName, phone }))
      }

      // 2. Reuse/update the selected pet or create it. The id is kept in the
      //    draft so a retry after an error doesn't create the pet twice.
      let petId = pet.id
      if (petId && !(await updatePet(petId, pet))) petId = null
      if (!petId) {
        petId = (await createPet(pet)).id
        setPet({ id: petId })
      }

      // 3. The database sets owner, price, status and booking code.
      const created = await createBooking({
        petId,
        serviceSlug: service.slug,
        isoDate: schedule.isoDate,
        time: schedule.time,
        address: location.address.trim(),
        apt: location.apt,
        zip: location.zip.trim(),
      })

      // Only now, with the booking stored, show the confirmation and drop
      // the draft (and its personal data) from the browser.
      navigate(`/booking/confirmation/${created.id}`, { replace: true })
      resetBooking()
    } catch (err) {
      setErrorKind(classifyBookingError(err))
      setError(toUserMessage(err, 'We could not complete your booking. Please try again.'))
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-background text-on-background">
      <BookingHeader showBack />
      <main className="flex-grow flex items-start justify-center py-lg px-margin-mobile md:px-margin-desktop">
        <div className="w-full max-w-3xl">
          <div className="mb-lg">
            <h1 className="font-headline-md text-headline-md md:font-display-lg md:text-display-lg text-primary mb-md">Review &amp; Confirm</h1>
            <ProgressSteps currentStep={4} />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter mb-lg">
            <SummaryCard icon="cut" title="Service" editTo="/booking/service">
              <p className="font-body-lg text-body-lg font-semibold text-on-surface">{service.name}</p>
              <p className="font-body-sm text-body-sm text-on-surface-variant mt-xs">{service.tagline}</p>
              <p className="font-body-md text-body-md text-primary font-semibold mt-sm">{service.priceLabel}</p>
            </SummaryCard>

            <SummaryCard icon="calendar_month" title="Appointment" editTo="/booking/schedule">
              <p className="font-body-lg text-body-lg font-semibold text-on-surface">{schedule.date}</p>
              <p className="font-body-sm text-body-sm text-on-surface-variant mt-xs">
                {schedule.time} (Virginia time) &middot; {service.duration}
              </p>
            </SummaryCard>

            <SummaryCard icon="pets" title="Pet" editTo="/booking/pet-info">
              <p className="font-body-lg text-body-lg font-semibold text-on-surface">{pet.name}</p>
              <p className="font-body-sm text-body-sm text-on-surface-variant">
                {[pet.breed, pet.size && sizeLabel(pet.size)].filter(Boolean).join(' · ') || 'No additional details'}
              </p>
              {pet.notes && <p className="font-body-sm text-body-sm text-on-surface-variant mt-xs">Notes: {pet.notes}</p>}
            </SummaryCard>

            <SummaryCard icon="location_on" title="Customer & Location" editTo="/booking/pet-info">
              <p className="font-body-sm text-body-sm text-on-surface-variant">Customer</p>
              <p className="font-body-md text-body-md text-on-surface">{customer.name}</p>
              <p className="font-body-sm text-body-sm text-on-surface-variant mb-sm break-words">
                {customer.email} &middot; {customer.phone}
              </p>
              <p className="font-body-sm text-body-sm text-on-surface-variant">Address</p>
              <p className="font-body-md text-body-md text-on-surface">
                {formatAddress({ address_line: location.address, address_apt: location.apt, zip: location.zip })}
              </p>
            </SummaryCard>
          </div>

          <div className="bg-surface-container rounded-xl p-md mb-lg flex justify-between items-center shadow-sm">
            <span className="font-headline-md text-headline-md text-on-surface">Estimated Total</span>
            <span className="font-display-lg-mobile text-display-lg-mobile md:font-display-lg md:text-display-lg text-primary">
              {formatPrice(service.price)} USD
            </span>
          </div>
          <p className="font-body-sm text-body-sm text-on-surface-variant flex items-center gap-xs mb-xl">
            <Icon name="info" className="text-[18px]" />
            The price is set from TIKA&apos;s current catalog when your booking is created.
          </p>

          {activeLimitReached && <ActiveLimitAlert className="mb-lg" />}
          {petLimitReached && (
            <Alert tone="error" className="mb-lg" action={<AlertLink to="/booking/pet-info">Choose a pet</AlertLink>}>
              You have {MAX_PETS} saved pets, the most an account can have. Please choose one of your saved pets for this booking.
            </Alert>
          )}
          {error && (
            <Alert tone="error" className="mb-lg" action={errorAction(errorKind)}>
              {error}
            </Alert>
          )}

          {authLoading ? (
            <LoadingState label="Checking your session…" />
          ) : isAuthenticated ? (
            <div className="flex flex-col-reverse md:flex-row gap-gutter justify-end">
              <Button variant="outline" onClick={() => navigate(-1)} disabled={submitting}>
                Back
              </Button>
              <Button variant="primary" onClick={handleConfirm} disabled={submitting || blocked} aria-busy={submitting}>
                {submitting ? 'Booking…' : 'Confirm Booking'}
              </Button>
            </div>
          ) : (
            <div className="bg-surface-container-low rounded-xl p-md border border-surface-variant flex flex-col md:flex-row md:items-center gap-md">
              <div className="flex items-start gap-sm flex-1">
                <Icon name="lock" className="text-secondary" />
                <p className="font-body-md text-body-md text-on-surface">
                  Sign in or create a free account to confirm. Your booking details will be kept.
                </p>
              </div>
              <div className="flex flex-col sm:flex-row gap-sm">
                <Button variant="outline" onClick={() => goToAuth('/login')}>
                  Sign In
                </Button>
                <Button variant="primary" onClick={() => goToAuth('/signup')}>
                  Create Account
                </Button>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  )
}
