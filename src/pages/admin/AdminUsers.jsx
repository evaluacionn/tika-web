import { useCallback, useEffect, useMemo, useState } from 'react'
import AdminLayout from '../../components/layout/AdminLayout.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Alert from '../../components/ui/Alert.jsx'
import LoadingState from '../../components/ui/LoadingState.jsx'
import { useAuth } from '../../context/AuthContext.jsx'
import { useBookingRules } from '../../hooks/useBookingRules.js'
import { ROLE_OPTIONS, accessChangeQuestion } from '../../data/accessChange.js'
import { listProfiles, updateUserAccess } from '../../lib/api/admin.js'
import { toUserMessage } from '../../lib/errors.js'


/**
 * Role and activation management through admin_update_user_access() — the
 * only path the database allows. Accounts are deactivated, never deleted.
 */
export default function AdminUsers() {
  const { user } = useAuth()
  const [profiles, setProfiles] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [message, setMessage] = useState(null)
  const [search, setSearch] = useState('')
  const [busyId, setBusyId] = useState(null)
  // Error of the last change, shown next to the affected user as well.
  const [rowError, setRowError] = useState(null)
  const { enforced } = useBookingRules()

  const load = useCallback(async () => {
    setError(null)
    try {
      setProfiles(await listProfiles())
    } catch (err) {
      setError(toUserMessage(err, 'We could not load users.'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    if (!term) return profiles
    return profiles.filter((p) => [p.full_name, p.email].filter(Boolean).some((v) => v.toLowerCase().includes(term)))
  }, [profiles, search])

  const change = async (profile, role, isActive) => {
    if (busyId) return
    if (!window.confirm(accessChangeQuestion(profile, role, isActive, { enforced }))) return
    setBusyId(profile.id)
    setError(null)
    setRowError(null)
    setMessage(null)
    try {
      await updateUserAccess(profile.id, role, isActive)
      setMessage(`${profile.full_name || profile.email} updated.`)
      await load()
    } catch (err) {
      const text = toUserMessage(err)
      setError(text)
      setRowError({ id: profile.id, text })
    } finally {
      setBusyId(null)
    }
  }

  return (
    <AdminLayout title="Users" subtitle="New accounts always start as customers. Promote groomers to Staff here.">
      <div className="relative mb-md max-w-md">
        <Icon name="search" className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none" />
        <input
          type="search"
          aria-label="Search users by name or email"
          placeholder="Search name or email…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full bg-surface-container-lowest border border-outline-variant rounded-lg pl-10 pr-sm py-2 font-body-sm text-body-sm focus:ring-1 focus:border-primary focus:ring-primary outline-none"
        />
      </div>
      {message && <Alert tone="success" className="mb-md">{message}</Alert>}
      {error && <Alert tone="error" className="mb-md">{error}</Alert>}

      {loading ? (
        <LoadingState label="Loading users…" />
      ) : (
        <ul className="bg-surface-container-lowest rounded-xl shadow-soft divide-y divide-surface-variant">
          {filtered.map((p) => {
            const isSelf = p.id === user.id
            return (
              <li key={p.id} className="p-md flex flex-col md:flex-row md:flex-wrap md:items-center gap-sm justify-between">
                <div className="min-w-0">
                  <p className="font-body-md text-body-md font-semibold text-on-surface truncate">
                    {p.full_name || '(no name)'} {isSelf && <span className="font-body-sm text-body-sm text-on-surface-variant">(you)</span>}
                  </p>
                  <p className="font-body-sm text-body-sm text-on-surface-variant truncate">
                    {p.email} {p.phone ? `· ${p.phone}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-sm">
                  <label className="sr-only" htmlFor={`role-${p.id}`}>
                    Role for {p.full_name || p.email}
                  </label>
                  <select
                    id={`role-${p.id}`}
                    value={p.role}
                    disabled={isSelf || busyId === p.id}
                    onChange={(e) => change(p, e.target.value, p.is_active)}
                    className="bg-surface-container-low border border-outline-variant rounded-lg px-sm py-2 font-body-sm text-body-sm disabled:opacity-50"
                  >
                    {ROLE_OPTIONS.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={isSelf || busyId === p.id}
                    onClick={() => change(p, p.role, !p.is_active)}
                    className={`font-label-bold text-label-bold px-sm py-xs rounded-full disabled:opacity-50 ${
                      p.is_active ? 'bg-primary-container text-on-primary-container' : 'bg-error-container text-on-error-container'
                    }`}
                    aria-label={`${p.is_active ? 'Deactivate' : 'Activate'} ${p.full_name || p.email}`}
                  >
                    {p.is_active ? 'Active' : 'Inactive'}
                  </button>
                </div>
                {rowError?.id === p.id && (
                  <p role="alert" className="md:basis-full font-body-sm text-body-sm text-error flex items-start gap-xs">
                    <Icon name="error" className="text-[18px]" />
                    {rowError.text}
                  </p>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </AdminLayout>
  )
}
