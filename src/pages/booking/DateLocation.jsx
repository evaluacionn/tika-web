import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import BookingHeader from '../../components/layout/BookingHeader.jsx'
import ProgressSteps from '../../components/ui/ProgressSteps.jsx'
import FormField from '../../components/ui/FormField.jsx'
import Button from '../../components/ui/Button.jsx'
import Icon from '../../components/ui/Icon.jsx'
import LoadingState from '../../components/ui/LoadingState.jsx'
import TimeSlotGroup from '../../components/ui/TimeSlotGroup.jsx'
import Alert from '../../components/ui/Alert.jsx'
import { useBooking } from '../../context/BookingContext.jsx'
import { useAuth } from '../../context/AuthContext.jsx'
import { useBookingRules } from '../../hooks/useBookingRules.js'
import ActiveLimitAlert from '../../components/booking/ActiveLimitAlert.jsx'
import { useActiveBookingLimit } from '../../hooks/useActiveBookingLimit.js'
import { useNow } from '../../hooks/useClock.js'
import { useSlotAvailability } from '../../hooks/useSlotAvailability.js'
import { formatIsoDateLabel, formatPrice } from '../../lib/format.js'
import { applyEarliestStart, earliestNewBookingStart } from '../../data/bookingRules.js'
import { TIME_SLOTS } from '../../data/timeSlots.js'
import { validateDateLocationForm, isValid, getBookingDateBounds, FIELD_LIMITS } from '../../utils/validation.js'

const SLOT_VALUES = TIME_SLOTS.map((s) => s.value)

export default function DateLocation() {
  const { booking, service, hasService, hasPetAndCustomer, catalogLoading, setLocation, setSchedule } = useBooking()
  const navigate = useNavigate()
  const activeLimit = useActiveBookingLimit()

  const [location, setLocationLocal] = useState(booking.location)
  const [isoDate, setIsoDate] = useState(booking.schedule.isoDate || '')
  const [time, setTime] = useState(booking.schedule.time)
  const [errors, setErrors] = useState({})

  const { isAdmin } = useAuth()
  const { enforced } = useBookingRules()
  // Refreshed every minute so the minimum notice stays accurate while the page is open.
  const now = useNow()
  // The 24 h notice is only applied here when the database enforces it
  // (admins are exempt). The server marks those times unavailable as well.
  const earliestMs = enforced ? earliestNewBookingStart({ isAdmin, now }) : null
  const { min: minDate, max: maxDate } = getBookingDateBounds(new Date(now), 90, { earliestMs })

  const { availability: serverAvailability, checking, error: availabilityError } = useSlotAvailability(service?.slug, isoDate)
  const availability = useMemo(
    () => applyEarliestStart(serverAvailability, isoDate, SLOT_VALUES, earliestMs),
    [serverAvailability, isoDate, earliestMs]
  )
  const noneAvailable = Boolean(isoDate) && !checking && !availabilityError && SLOT_VALUES.every((s) => availability[s] === false)

  useEffect(() => {
    if (catalogLoading) return
    if (!hasService) navigate('/booking/service', { replace: true })
    else if (!hasPetAndCustomer) navigate('/booking/pet-info', { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasService, hasPetAndCustomer, catalogLoading])

  // Drop a selected slot that turns out to be unavailable on the chosen date.
  useEffect(() => {
    if (time && availability[time] === false) setTime(null)
  }, [availability, time])

  const updateLocation = (field) => (e) => setLocationLocal((l) => ({ ...l, [field]: e.target.value }))

  const handleContinue = () => {
    if (activeLimit.reached) return
    const validationErrors = validateDateLocationForm(
      { location, schedule: { isoDate, time } },
      { earliestMs: enforced ? earliestNewBookingStart({ isAdmin }) : undefined }
    )
    if (time && availability[time] === false) validationErrors.time = 'This time is no longer available. Please choose another.'
    setErrors(validationErrors)
    if (!isValid(validationErrors)) return

    setLocation(location)
    setSchedule({ date: formatIsoDateLabel(isoDate), isoDate, time })
    navigate('/booking/review')
  }

  if (catalogLoading) return <LoadingState fullPage />
  if (!hasService || !hasPetAndCustomer) return null

  return (
    <div className="min-h-screen flex flex-col bg-background text-on-background">
      <BookingHeader showBack />
      <main className="flex-grow w-full max-w-max-width mx-auto px-margin-mobile md:px-margin-desktop py-xl">
        <ProgressSteps currentStep={3} />
        {activeLimit.reached && <ActiveLimitAlert className="mb-lg" />}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-xl">
          <section className="lg:col-span-7 space-y-lg">
            <div>
              <h1 className="font-display-lg-mobile text-display-lg-mobile text-on-surface mb-xs">Where are we going?</h1>
              <p className="font-body-md text-body-md text-on-surface-variant">
                Indicate where and when we will visit {booking.pet.name || 'your pet'}.
              </p>
            </div>

            <div className="bg-surface-container-lowest p-md rounded-xl ambient-shadow space-y-4">
              <FormField
                label="Full Street Address"
                name="address"
                required
                icon="location_on"
                autoComplete="street-address"
                placeholder="123 Main St, Richmond"
                hint="Street and city. We only serve Virginia, so there is no need to add the state."
                maxLength={FIELD_LIMITS.address}
                value={location.address}
                onChange={updateLocation('address')}
                error={errors.address}
              />
              <div className="grid grid-cols-2 gap-gutter">
                <FormField
                  label="Apt / Suite (Optional)"
                  name="apt"
                  placeholder="Apt 4B"
                  maxLength={FIELD_LIMITS.apt}
                  value={location.apt}
                  onChange={updateLocation('apt')}
                  error={errors.apt}
                />
                <FormField
                  label="ZIP Code"
                  name="zip"
                  required
                  autoComplete="postal-code"
                  placeholder="23219"
                  maxLength={10}
                  value={location.zip}
                  onChange={updateLocation('zip')}
                  error={errors.zip}
                />
              </div>
            </div>

            <div className="space-y-md">
              <h2 className="font-headline-sm text-headline-sm text-on-surface">Select Date</h2>
              <FormField
                label="Appointment date"
                name="date"
                type="date"
                required
                min={minDate}
                max={maxDate}
                hint={
                  earliestMs != null && !isAdmin
                    ? 'Bookings need at least 24 hours’ notice. Times are shown in Virginia (Eastern) time.'
                    : 'Times are shown in Virginia (Eastern) time.'
                }
                value={isoDate}
                onChange={(e) => setIsoDate(e.target.value)}
                error={errors.date}
              />
            </div>

            <TimeSlotGroup value={time} onChange={setTime} availability={availability} checking={checking} error={errors.time} />
            {noneAvailable && <Alert tone="info">No times are available on this date. Please try another day.</Alert>}
            {availabilityError && (
              <p className="font-body-sm text-body-sm text-on-surface-variant flex items-center gap-xs">
                <Icon name="info" className="text-[18px]" />
                {availabilityError} You can still continue; we&apos;ll confirm availability when you book.
              </p>
            )}
          </section>

          <aside className="lg:col-span-5">
            <div className="bg-surface-container-highest rounded-2xl p-lg lg:sticky lg:top-32 flex flex-col gap-md">
              <h2 className="font-headline-sm text-headline-sm text-on-background border-b border-outline-variant pb-4">Booking Summary</h2>
              <div className="flex justify-between items-start">
                <div>
                  <h3 className="font-body-md text-body-md font-semibold text-on-background">{service?.name ?? 'No service selected'}</h3>
                  <p className="font-body-sm text-body-sm text-on-surface-variant">
                    For {booking.pet.name || '—'} {booking.pet.breed ? `(${booking.pet.breed})` : ''}
                  </p>
                </div>
                <span className="font-body-md text-body-md font-bold text-on-background">{service?.priceLabel ?? '—'}</span>
              </div>
              <div className="flex gap-3">
                <div className="w-10 h-10 rounded-lg bg-surface flex items-center justify-center text-primary">
                  <Icon name="person" />
                </div>
                <div>
                  <h3 className="font-body-md text-body-md font-semibold text-on-background">{booking.customer.name || '—'}</h3>
                  <p className="font-body-sm text-body-sm text-on-surface-variant">{booking.customer.email || '—'}</p>
                </div>
              </div>
              <div className="border-t border-outline-variant pt-4 mt-2 flex justify-between items-center" aria-live="polite">
                <span className="font-body-lg text-body-lg font-semibold text-on-background">Total Estimated Price</span>
                <span className="font-headline-md text-headline-md font-bold text-primary">
                  {service ? `${formatPrice(service.price)} USD` : '—'}
                </span>
              </div>
            </div>
          </aside>
        </div>

        <div className="flex flex-col-reverse md:flex-row justify-between items-center gap-md pt-xl mt-xl border-t border-surface-variant">
          <Button variant="outline" className="w-full md:w-auto" onClick={() => navigate(-1)}>
            <Icon name="arrow_back" />
            Back
          </Button>
          <Button
            variant="primary"
            className="w-full md:w-auto"
            onClick={handleContinue}
            disabled={activeLimit.reached}
            aria-describedby={activeLimit.reached ? 'activeLimitAlert' : undefined}
          >
            Review &amp; Confirm
            <Icon name="arrow_forward" />
          </Button>
        </div>
      </main>
    </div>
  )
}
