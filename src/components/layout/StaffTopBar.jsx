import { Link, NavLink, useNavigate } from 'react-router-dom'
import Icon from '../ui/Icon.jsx'
import { useAuth } from '../../context/AuthContext.jsx'

const ADMIN_LINKS = [
  { to: '/staff', label: 'Appointments', icon: 'calendar_month', end: true },
  { to: '/admin/services', label: 'Services', icon: 'content_cut' },
  { to: '/admin/users', label: 'Users', icon: 'group' },
]

/**
 * Staff-area header. Deliberately does NOT reuse the public TopNavBar —
 * the original staff_dashboard_tika export incorrectly carried the public
 * marketing nav ("Servicios", "Agendar Cita") into the internal tool. This
 * is a plain internal-tool header instead.
 */
export default function StaffTopBar() {
  const { profile, isAdmin, signOut } = useAuth()
  const navigate = useNavigate()

  const handleSignOut = async () => {
    await signOut()
    navigate('/')
  }

  return (
    <header className="fixed top-0 w-full z-50 bg-surface/90 backdrop-blur-md shadow-sm">
      <div className="max-w-[1400px] mx-auto flex justify-between items-center gap-sm px-margin-mobile md:px-margin-desktop py-base h-20">
        <div className="flex items-center gap-sm min-w-0">
          <span className="font-display-lg-mobile text-display-lg-mobile font-bold text-primary">TIKA</span>
          <span className="hidden sm:inline font-label-bold text-label-bold text-on-surface-variant uppercase tracking-wider border-l border-outline-variant pl-sm ml-1">
            {isAdmin ? 'Admin Portal' : 'Staff Portal'}
          </span>
        </div>

        {isAdmin && (
          <nav aria-label="Admin sections" className="flex gap-xs overflow-x-auto hide-scrollbar">
            {ADMIN_LINKS.map((link) => (
              <NavLink
                key={link.to}
                to={link.to}
                end={link.end}
                className={({ isActive }) =>
                  `flex items-center gap-xs px-sm py-xs rounded-full font-body-sm text-body-sm whitespace-nowrap transition-colors ${
                    isActive ? 'bg-primary-container text-on-primary-container' : 'text-on-surface-variant hover:text-primary'
                  }`
                }
              >
                <Icon name={link.icon} className="text-[18px]" />
                <span className="hidden md:inline">{link.label}</span>
              </NavLink>
            ))}
          </nav>
        )}

        <div className="flex items-center gap-sm">
          <span className="hidden lg:inline font-body-sm text-body-sm text-on-surface-variant">{profile?.full_name}</span>
          <Link to="/" className="flex items-center gap-xs text-on-surface-variant hover:text-primary transition-colors font-body-sm text-body-sm">
            <Icon name="home" className="text-[20px]" />
            <span className="hidden sm:inline">Public site</span>
          </Link>
          <button
            type="button"
            onClick={handleSignOut}
            className="flex items-center gap-xs text-on-surface-variant hover:text-primary transition-colors font-body-sm text-body-sm"
          >
            <Icon name="logout" className="text-[20px]" />
            <span className="hidden sm:inline">Sign out</span>
          </button>
        </div>
      </div>
    </header>
  )
}
