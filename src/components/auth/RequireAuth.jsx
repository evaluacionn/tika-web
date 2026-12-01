import { Link, Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext.jsx'
import LoadingState from '../ui/LoadingState.jsx'
import Icon from '../ui/Icon.jsx'
import Button from '../ui/Button.jsx'

/**
 * Route guard for private screens. It only improves the experience: the
 * real authorization happens in the database (RLS + RPC role checks), so a
 * user who bypasses this component still cannot read or change other data.
 */
export default function RequireAuth({ roles, children }) {
  const { user, profile, loading, profileError, refreshProfile } = useAuth()
  const location = useLocation()

  if (loading) return <LoadingState label="Checking your session…" fullPage />

  if (!user) {
    const next = encodeURIComponent(`${location.pathname}${location.search}`)
    return <Navigate to={`/login?next=${next}`} replace />
  }

  if (!profile) {
    return (
      <AccessMessage
        icon="error"
        title="We couldn't load your account"
        text="Please check your connection and try again."
        action={<Button onClick={refreshProfile}>Try again</Button>}
      />
    )
  }

  if (roles && !roles.includes(profile.role)) {
    return (
      <AccessMessage
        icon="lock"
        title="This area is restricted"
        text="Your account doesn't have access to this page."
        action={
          <Button as={Link} to="/" variant="outline">
            Back to Home
          </Button>
        }
      />
    )
  }

  return children
}

function AccessMessage({ icon, title, text, action }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-margin-mobile">
      <div className="bg-surface-container-lowest rounded-xl shadow-soft p-lg max-w-md w-full text-center flex flex-col items-center gap-sm">
        <Icon name={icon} className="text-secondary text-[40px]" />
        <h1 className="font-headline-md text-headline-md text-primary">{title}</h1>
        <p className="font-body-md text-body-md text-on-surface-variant mb-sm">{text}</p>
        {action}
      </div>
    </div>
  )
}
