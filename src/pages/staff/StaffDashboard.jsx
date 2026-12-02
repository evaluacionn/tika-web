import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import StaffTopBar from '../../components/layout/StaffTopBar.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Alert from '../../components/ui/Alert.jsx'
import LoadingState from '../../components/ui/LoadingState.jsx'
import StatusBadge from '../../components/ui/StatusBadge.jsx'
import StatusHistory from '../../components/booking/StatusHistory.jsx'
import RescheduleForm from '../../components/booking/RescheduleForm.jsx'
import StaffNotes from '../../components/staff/StaffNotes.jsx'
import AdminBookingControls from '../../components/staff/AdminBookingControls.jsx'
import { useAuth } from '../../context/AuthContext.jsx'
import { useBookingRules } from '../../hooks/useBookingRules.js'
import { useInstantReached } from '../../hooks/useClock.js'
import {
  getStatusHistory,
  listActiveStaff,
  listDashboardBookings,
  listMyCancelledAssignments,
  setBookingStatus,
} from '../../lib/api/bookings.js'
import { toUserMessage } from '../../lib/errors.js'
import {
  formatDateShort,
  formatDateTime,
  formatPrice,
  formatStreet,
  formatTime,
  toVirginiaIsoDate,
  virginiaTimeToDate,
} from '../../lib/format.js'
import { NEXT_STATUS_ACTION, nextActionAvailableAt } from '../../data/bookingStatus.js'
import { STAFF_COMPLETED_VISIBILITY_DAYS } from '../../data/bookingRules.js'
import { UPCOMING_EXCLUDED_STATUSES, buildStaffList, statusOptionsFor } from '../../data/staffDashboard.js'
import { sizeLabel, temperamentLabel } from '../../data/petOptions.js'

/**
 * Staff / admin appointment dashboard backed by Supabase. RLS decides what
 * each user receives: a groomer only gets the bookings assigned to them
 * (with the pet and customer data needed for the visit); an admin gets all.
 * A groomer's cancelled visits come from list_my_cancelled_assignments()
 * and are listed as restricted entries, without personal data or actions
 * (see src/data/staffDashboard.js).
 */
const RANGES = [
  { id: 'today', label: 'Today', title: "Today's Appointments" },
  { id: 'upcoming', label: 'Upcoming', title: 'Upcoming Appointments' },
  { id: 'past', label: 'Past', title: 'Past Appointments' },
  { id: 'all', label: 'All', title: 'All Appointments' },
]

// Upcoming lists work still to do: finished and cancelled visits are left
// out (they remain available under Today, Past and All).
function rangeQuery(range) {
  const todayIso = toVirginiaIsoDate()
  const startOfToday = virginiaTimeToDate(todayIso)
  const [y, m, d] = todayIso.split('-').map(Number)
  const tomorrowIso = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
  const startOfTomorrow = virginiaTimeToDate(tomorrowIso)
  switch (range) {
    case 'today':
      return { from: startOfToday, to: startOfTomorrow }
    case 'upcoming':
      return { from: startOfToday, excludeStatuses: UPCOMING_EXCLUDED_STATUSES }
    case 'past':
      return { to: startOfToday, ascending: false }
    default:
      return { ascending: false }
  }
}

const initials = (name) =>
  (name ?? '?')
    .split(' ')
    .filter(Boolean)
    .map((n) => n[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()

export default function StaffDashboard() {
  const { isAdmin } = useAuth()
  const { enforced } = useBookingRules()
  // A groomer on a database that enforces the staff visibility window
  // (only used for the status filter options; the list itself works the
  // same way in every detection state).
  const staffWindow = enforced && !isAdmin
  const [range, setRange] = useState('today')
  const [statusFilter, setStatusFilter] = useState('')
  const [search, setSearch] = useState('')
  // Everything loaded for one range, replaced in a single update so the
  // bookings, cancelled visits and bounds always belong to the same range.
  const [data, setData] = useState({ range: null, bookings: [], cancelled: null, cancelledFailed: false, bounds: {}, ascending: true })
  const [staff, setStaff] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [selectedId, setSelectedId] = useState(null)
  const [mobileView, setMobileView] = useState('list') // 'list' | 'detail'
  const latestLoad = useRef(0)

  const load = useCallback(async () => {
    const loadId = ++latestLoad.current
    setError(null)
    const query = rangeQuery(range)
    try {
      // Groomers also get their cancelled visits (schedule data only). If that
      // secondary list fails, the main list is still shown, with a notice.
      const [bookings, cancelledResult] = await Promise.all([
        listDashboardBookings(query),
        isAdmin
          ? Promise.resolve({ rows: null, failed: false })
          : listMyCancelledAssignments().then(
              (rows) => ({ rows, failed: false }),
              () => ({ rows: null, failed: true })
            ),
      ])
      if (loadId !== latestLoad.current) return // a newer range was requested meanwhile
      setData({
        range,
        bookings,
        cancelled: cancelledResult.rows,
        cancelledFailed: cancelledResult.failed,
        bounds: { from: query.from ?? null, to: query.to ?? null },
        ascending: query.ascending ?? true,
      })
    } catch (err) {
      if (loadId !== latestLoad.current) return
      setError(toUserMessage(err, 'We could not load appointments.'))
    } finally {
      if (loadId === latestLoad.current) setLoading(false)
    }
  }, [range, isAdmin])

  useEffect(() => {
    setLoading(true)
    load()
  }, [load])

  useEffect(() => {
    if (!isAdmin) return
    listActiveStaff()
      .then(setStaff)
      .catch(() => setStaff([]))
  }, [isAdmin])

  const filtered = useMemo(
    () =>
      data.range === range
        ? buildStaffList({
            bookings: data.bookings,
            cancelled: data.cancelled,
            range: data.range,
            bounds: data.bounds,
            ascending: data.ascending,
            statusFilter,
            search,
          })
        : [],
    [data, range, statusFilter, search]
  )

  // Statuses that the current range never returns are not offered as filters.
  const statusOptions = useMemo(() => statusOptionsFor({ range, staffWindow }), [range, staffWindow])

  useEffect(() => {
    if (statusFilter && !statusOptions.some((o) => o.value === statusFilter)) setStatusFilter('')
  }, [statusFilter, statusOptions])

  const selected = filtered.find((b) => b.id === selectedId) ?? filtered[0] ?? null

  const handleSelect = (id) => {
    setSelectedId(id)
    setMobileView('detail')
  }

  const title = RANGES.find((r) => r.id === range)?.title

  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface">
      <StaffTopBar />
      <div className="max-w-[1400px] w-full mx-auto pt-24 flex-1 flex gap-gutter px-margin-mobile md:px-margin-desktop pb-xl">
        <main className="flex-1 flex flex-col lg:flex-row gap-gutter w-full">
          {/* Appointment list */}
          <section className={`flex-1 min-w-0 lg:min-w-[350px] ${mobileView === 'detail' ? 'hidden lg:block' : 'block'}`}>
            <header className="mb-md flex justify-between items-end border-b border-surface-variant pb-sm">
              <h1 className="font-headline-md text-headline-md text-primary">{title}</h1>
              <span className="font-body-sm text-body-sm text-on-surface-variant">
                {isAdmin ? 'All groomers' : 'Assigned to you'} · {filtered.length}
              </span>
            </header>

            <div className="flex flex-col gap-sm mb-md">
              <div role="tablist" aria-label="Date range" className="inline-flex bg-surface-container-low rounded-full p-xs self-start">
                {RANGES.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    role="tab"
                    aria-selected={range === r.id}
                    onClick={() => setRange(r.id)}
                    className={`px-md py-xs rounded-full font-body-sm text-body-sm transition-colors ${
                      range === r.id ? 'bg-primary text-on-primary font-semibold' : 'text-on-surface-variant hover:text-primary'
                    }`}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-sm">
                <div className="relative sm:col-span-2">
                  <Icon name="search" className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none" />
                  <input
                    type="search"
                    aria-label="Search by pet, customer, address or booking ID"
                    placeholder="Search pet, customer, ID…"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="w-full bg-surface-container-lowest border border-outline-variant rounded-lg pl-10 pr-sm py-2 font-body-sm text-body-sm focus:ring-1 focus:border-primary focus:ring-primary outline-none"
                  />
                </div>
                <select
                  aria-label="Filter by status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="bg-surface-container-lowest border border-outline-variant rounded-lg px-sm py-2 font-body-sm text-body-sm focus:ring-1 focus:border-primary focus:ring-primary outline-none"
                >
                  <option value="">All statuses</option>
                  {statusOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              {staffWindow && range === 'past' && (
                <p className="font-body-sm text-body-sm text-on-surface-variant flex items-center gap-xs">
                  <Icon name="info" className="text-[18px]" />
                  Completed visits stay here for {STAFF_COMPLETED_VISIBILITY_DAYS} days after the appointment.
                </p>
              )}
            </div>

            {loading ? (
              <LoadingState label="Loading appointments…" />
            ) : error ? (
              <Alert
                tone="error"
                action={
                  <button type="button" onClick={load} className="font-label-bold text-label-bold underline">
                    Try again
                  </button>
                }
              >
                {error}
              </Alert>
            ) : filtered.length === 0 ? (
              <div className="bg-surface-container-lowest rounded-xl shadow-soft p-lg text-center flex flex-col items-center gap-sm">
                <Icon name="event_available" className="text-secondary text-[40px]" />
                <p className="font-body-md text-body-md text-on-surface-variant">No appointments match these filters.</p>
              </div>
            ) : (
              <div className="flex flex-col gap-base">
                {filtered.map((appt) => {
                  const isSelected = appt.id === selected?.id
                  return (
                    <button
                      type="button"
                      key={appt.id}
                      onClick={() => handleSelect(appt.id)}
                      className={`text-left bg-surface-container-lowest rounded-xl shadow-soft p-md transition-all relative overflow-hidden border ${
                        isSelected ? 'border-primary' : 'border-transparent hover:border-surface-variant'
                      }`}
                    >
                      {isSelected && <div className="absolute left-0 top-0 bottom-0 w-1 bg-primary" />}
                      <div className="flex justify-between items-start mb-sm gap-sm">
                        <div>
                          <span className="font-headline-sm text-headline-sm text-on-surface">{formatTime(appt.scheduled_start)}</span>
                          {range !== 'today' && (
                            <span className="block font-body-sm text-body-sm text-on-surface-variant">{formatDateShort(appt.scheduled_start)}</span>
                          )}
                        </div>
                        <StatusBadge status={appt.status} />
                      </div>
                      {appt.restricted ? (
                        <RestrictedCardBody appt={appt} />
                      ) : (
                      <>
                      <div className="flex items-center gap-md mb-sm">
                        <div className="w-12 h-12 rounded-full overflow-hidden border border-surface-variant bg-surface-variant flex items-center justify-center flex-shrink-0">
                          <Icon name="pets" className="text-outline" />
                        </div>
                        <div>
                          <h3 className="font-headline-sm text-headline-sm text-on-surface">{appt.pet?.name ?? 'Pet'}</h3>
                          <p className="font-body-sm text-body-sm text-on-surface-variant">
                            {[appt.pet?.breed, appt.pet?.size && sizeLabel(appt.pet.size)].filter(Boolean).join(' · ') || '—'}
                          </p>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-sm pt-sm border-t border-surface-variant">
                        <div>
                          <p className="font-label-bold text-label-bold text-on-surface-variant mb-xs">CUSTOMER</p>
                          <p className="font-body-md text-body-md text-on-surface truncate">{appt.customer?.full_name ?? '—'}</p>
                        </div>
                        <div>
                          <p className="font-label-bold text-label-bold text-on-surface-variant mb-xs">
                            {isAdmin ? 'GROOMER' : 'SERVICE'}
                          </p>
                          <p className="font-body-md text-body-md text-on-surface truncate">
                            {isAdmin ? appt.staff?.full_name ?? 'Unassigned' : appt.service?.name ?? '—'}
                          </p>
                        </div>
                      </div>
                      </>
                      )}
                    </button>
                  )
                })}
              </div>
            )}
            {!loading && !error && data.cancelledFailed && ['all', 'today'].includes(range) && (
              <p className="mt-sm font-body-sm text-body-sm text-on-surface-variant flex items-center gap-xs">
                <Icon name="info" className="text-[18px]" />
                Cancelled visits could not be loaded right now.
              </p>
            )}
          </section>

          {/* Detail panel */}
          <section className={`flex-1 lg:max-w-[450px] ${mobileView === 'list' ? 'hidden lg:block' : 'block'}`}>
            {selected?.restricted ? (
              <CancelledVisitPanel key={selected.id} visit={selected} onBack={() => setMobileView('list')} />
            ) : selected ? (
              <BookingPanel
                key={selected.id}
                booking={selected}
                isAdmin={isAdmin}
                staff={staff}
                onBack={() => setMobileView('list')}
                onChanged={load}
              />
            ) : (
              !loading && (
                <div className="bg-surface-container-lowest rounded-xl shadow-soft p-md text-center font-body-md text-body-md text-on-surface-variant">
                  Select an appointment to see its details.
                </div>
              )
            )}
          </section>
        </main>
      </div>
    </div>
  )
}

const RESTRICTED_NOTE = 'This visit was cancelled. Customer and pet details are no longer available.'

// List card of a groomer's cancelled visit: schedule data only.
function RestrictedCardBody({ appt }) {
  return (
    <>
      <div className="flex items-center gap-md mb-sm">
        <div className="w-12 h-12 rounded-full border border-surface-variant bg-surface-variant flex items-center justify-center flex-shrink-0">
          <Icon name="event_busy" className="text-outline" />
        </div>
        <div className="min-w-0">
          <h3 className="font-headline-sm text-headline-sm text-on-surface truncate">{appt.service?.name ?? 'Service'}</h3>
          <p className="font-body-sm text-body-sm text-on-surface-variant">#{appt.booking_code}</p>
        </div>
      </div>
      <p className="pt-sm border-t border-surface-variant font-body-sm text-body-sm text-on-surface-variant">{RESTRICTED_NOTE}</p>
    </>
  )
}

/**
 * Detail of a groomer's cancelled visit (list_my_cancelled_assignments):
 * schedule data only. Nothing else is requested — RLS would refuse the
 * history and notes anyway — and there are no actions.
 */
function CancelledVisitPanel({ visit, onBack }) {
  return (
    <div className="bg-surface-container-lowest rounded-xl shadow-soft p-md lg:sticky lg:top-28 flex flex-col gap-md">
      <button
        type="button"
        onClick={onBack}
        className="lg:hidden flex items-center gap-xs text-on-surface-variant font-label-bold text-label-bold mb-xs"
      >
        <Icon name="arrow_back" className="text-[18px]" /> Back to list
      </button>

      <div className="flex items-start justify-between gap-sm">
        <div className="flex items-center gap-md">
          <div className="w-20 h-20 rounded-xl bg-surface-variant flex items-center justify-center flex-shrink-0">
            <Icon name="event_busy" className="text-outline text-[32px]" />
          </div>
          <div>
            <h2 className="font-display-lg-mobile text-display-lg-mobile text-on-surface mb-xs">{visit.service?.name ?? 'Service'}</h2>
            <StatusBadge status="cancelled" />
          </div>
        </div>
        <span className="font-body-sm text-body-sm text-on-surface-variant">#{visit.booking_code}</span>
      </div>

      <div className="bg-surface-container p-sm rounded-lg">
        <p className="font-label-bold text-label-bold text-primary mb-xs">WAS SCHEDULED FOR</p>
        <p className="font-headline-sm text-headline-sm text-on-surface">
          {formatTime(visit.scheduled_start)} – {formatTime(visit.scheduled_end)}
        </p>
        <p className="font-body-sm text-body-sm text-on-surface-variant">{formatDateShort(visit.scheduled_start)} (Virginia time)</p>
        {visit.cancelled_at && (
          <p className="font-body-sm text-body-sm text-on-surface-variant mt-xs">Cancelled {formatDateTime(visit.cancelled_at)}</p>
        )}
      </div>

      <Alert tone="info">{RESTRICTED_NOTE} No action is needed.</Alert>
    </div>
  )
}

function BookingPanel({ booking, isAdmin, staff, onBack, onChanged }) {
  const [history, setHistory] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [showReschedule, setShowReschedule] = useState(false)

  useEffect(() => {
    let active = true
    getStatusHistory(booking.id)
      .then((rows) => active && setHistory(rows))
      .catch(() => active && setHistory([]))
    return () => {
      active = false
    }
  }, [booking.id, booking.status])

  const nextAction = booking.assigned_staff_id ? NEXT_STATUS_ACTION[booking.status] : null
  const canReschedule = isAdmin && ['pending', 'confirmed'].includes(booking.status)
  const { pet, customer } = booking

  // The next step is only enabled once the database would accept it
  // (Start Trip / Start Service: 3 h before the start; Complete: at the start).
  // useInstantReached reads the clock on every render, so the answer is never
  // left over from a previous booking or status.
  const availableAtMs = nextAction ? nextActionAvailableAt(booking)?.getTime() ?? null : null
  const tooEarly = !useInstantReached(availableAtMs)

  const handleNextStatus = async () => {
    if (busy || !nextAction || tooEarly) return
    setBusy(true)
    setError(null)
    try {
      await setBookingStatus(booking.id, nextAction.status)
      await onChanged()
    } catch (err) {
      setError(toUserMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="bg-surface-container-lowest rounded-xl shadow-soft p-md lg:sticky lg:top-28 lg:max-h-[calc(100vh-8rem)] lg:overflow-y-auto flex flex-col gap-md">
      <button
        type="button"
        onClick={onBack}
        className="lg:hidden flex items-center gap-xs text-on-surface-variant font-label-bold text-label-bold mb-xs"
      >
        <Icon name="arrow_back" className="text-[18px]" /> Back to list
      </button>

      <div className="flex items-start justify-between">
        <div className="flex items-center gap-md">
          <div className="w-20 h-20 rounded-xl overflow-hidden shadow-sm bg-surface-variant flex items-center justify-center flex-shrink-0">
            <Icon name="pets" className="text-outline text-[32px]" />
          </div>
          <div>
            <h2 className="font-display-lg-mobile text-display-lg-mobile text-on-surface mb-xs">{pet?.name ?? 'Pet'}</h2>
            <StatusBadge status={booking.status} />
          </div>
        </div>
        <span className="font-body-sm text-body-sm text-on-surface-variant">#{booking.booking_code}</span>
      </div>

      {error && <Alert tone="error">{error}</Alert>}

      <div className="grid grid-cols-2 gap-sm">
        <div className="col-span-2 bg-surface-container p-sm rounded-lg flex items-center justify-between gap-sm">
          <div>
            <p className="font-label-bold text-label-bold text-primary mb-xs">SCHEDULED FOR</p>
            <p className="font-headline-sm text-headline-sm text-on-surface">{formatTime(booking.scheduled_start)}</p>
            <p className="font-body-sm text-body-sm text-on-surface-variant">{formatDateShort(booking.scheduled_start)}</p>
          </div>
          <div className="text-right">
            <p className="font-label-bold text-label-bold text-primary mb-xs">SERVICE</p>
            <p className="font-headline-sm text-headline-sm text-on-surface">{booking.service?.name ?? '—'}</p>
            <p className="font-body-sm text-body-sm text-on-surface-variant">{formatPrice(booking.price)}</p>
          </div>
        </div>

        <div className="col-span-2 bg-surface p-sm rounded-lg border border-surface-variant flex items-center justify-between">
          <div className="flex items-center gap-sm min-w-0">
            <div className="w-10 h-10 rounded-full bg-secondary-container text-on-secondary-container flex items-center justify-center font-headline-sm flex-shrink-0">
              {initials(customer?.full_name)}
            </div>
            <div className="min-w-0">
              <p className="font-body-md text-body-md font-bold text-on-surface truncate">{customer?.full_name ?? 'Customer details unavailable'}</p>
              <p className="font-body-sm text-body-sm text-on-surface-variant">{customer?.phone ?? '—'}</p>
            </div>
          </div>
          {customer?.phone && (
            <div className="flex gap-xs">
              <a
                href={`tel:${customer.phone.replace(/[^\d+]/g, '')}`}
                aria-label={`Call ${customer.full_name}`}
                className="w-10 h-10 rounded-full bg-surface-container-high flex items-center justify-center text-primary hover:bg-primary-container hover:text-on-primary-container transition-colors"
              >
                <Icon name="call" />
              </a>
              <a
                href={`sms:${customer.phone.replace(/[^\d+]/g, '')}`}
                aria-label={`Text ${customer.full_name}`}
                className="w-10 h-10 rounded-full bg-surface-container-high flex items-center justify-center text-primary hover:bg-primary-container hover:text-on-primary-container transition-colors"
              >
                <Icon name="chat" />
              </a>
            </div>
          )}
        </div>

        <div className="col-span-2 bg-surface p-sm rounded-lg border border-surface-variant">
          <div className="flex items-start gap-sm">
            <Icon name="location_on" className="text-outline mt-xs" />
            <div>
              <p className="font-body-md text-body-md text-on-surface">{formatStreet(booking)}</p>
              <p className="font-body-sm text-body-sm text-on-surface-variant">
                {booking.state || 'VA'} {booking.zip}
              </p>
            </div>
          </div>
        </div>

        <div className="col-span-2 mt-sm">
          <h3 className="font-headline-sm text-headline-sm text-primary border-b border-surface-variant pb-xs mb-sm">Pet Profile &amp; Notes</h3>
          <div className="flex flex-wrap gap-xs mb-sm">
            {[pet?.breed, pet?.size && sizeLabel(pet.size), pet?.age_years != null && `${Number(pet.age_years)} yrs`]
              .filter(Boolean)
              .map((chip) => (
                <span key={chip} className="bg-surface-variant text-on-surface-variant font-label-bold text-label-bold px-sm py-xs rounded-md">
                  {chip}
                </span>
              ))}
          </div>
          <div className="bg-error-container/30 border border-error-container rounded-lg p-sm mb-sm flex items-start gap-sm">
            <Icon name="warning" className="text-error" />
            <div>
              <p className="font-label-bold text-label-bold text-error mb-xs">ALLERGIES / SPECIAL NEEDS</p>
              <p className="font-body-sm text-body-sm text-on-surface">{pet?.notes || 'None reported.'}</p>
            </div>
          </div>
          <div className="bg-surface p-sm rounded-lg border border-surface-variant flex items-start gap-sm mb-sm">
            <Icon name="psychology" className="text-secondary" />
            <div>
              <p className="font-label-bold text-label-bold text-secondary mb-xs">TEMPERAMENT</p>
              <p className="font-body-sm text-body-sm text-on-surface">{temperamentLabel(pet?.temperament) ?? 'Not specified.'}</p>
            </div>
          </div>
          {booking.customer_notes && (
            <div className="bg-surface p-sm rounded-lg border border-surface-variant flex items-start gap-sm mb-sm">
              <Icon name="chat_bubble" className="text-secondary" />
              <div>
                <p className="font-label-bold text-label-bold text-secondary mb-xs">CUSTOMER NOTES</p>
                <p className="font-body-sm text-body-sm text-on-surface">{booking.customer_notes}</p>
              </div>
            </div>
          )}
          {booking.status !== 'cancelled' && <StaffNotes bookingId={booking.id} />}
        </div>

        <div className="col-span-2 mt-sm">
          <h3 className="font-headline-sm text-headline-sm text-primary border-b border-surface-variant pb-xs mb-sm">Status History</h3>
          <StatusHistory history={history} />
        </div>

        {isAdmin && <AdminBookingControls booking={booking} staff={staff} onChanged={onChanged} />}
      </div>

      {showReschedule && canReschedule && (
        <RescheduleForm
          booking={booking}
          isAdmin={isAdmin}
          onDone={async () => {
            setShowReschedule(false)
            await onChanged()
          }}
          onCancel={() => setShowReschedule(false)}
        />
      )}

      {(canReschedule || nextAction) && (
        <div className="mt-auto pt-md flex flex-col gap-xs">
          <div className="flex gap-sm">
            {canReschedule && (
              <button
                type="button"
                onClick={() => setShowReschedule((v) => !v)}
                className="flex-1 bg-surface-container-high text-primary font-body-md text-body-md py-sm rounded-lg hover:bg-surface-variant transition-colors"
              >
                Reschedule
              </button>
            )}
            {nextAction && (
              <button
                type="button"
                onClick={handleNextStatus}
                disabled={busy || tooEarly}
                aria-describedby={tooEarly ? `nextActionHint-${booking.id}` : undefined}
                className="flex-1 bg-primary text-on-primary font-body-md text-body-md py-sm rounded-lg hover:bg-primary-container hover:text-on-primary-container transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-primary disabled:hover:text-on-primary"
              >
                {busy ? 'Updating…' : nextAction.label}
              </button>
            )}
          </div>
          {nextAction && tooEarly && (
            <p id={`nextActionHint-${booking.id}`} className="font-body-sm text-body-sm text-on-surface-variant flex items-center gap-xs">
              <Icon name="schedule" className="text-[18px]" />
              {nextAction.label} available from {formatDateTime(availableAtMs)} (Virginia time).
            </p>
          )}
        </div>
      )}
    </div>
  )
}
