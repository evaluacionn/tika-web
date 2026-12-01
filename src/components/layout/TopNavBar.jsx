import { useState } from 'react'
import { NavLink, Link, useNavigate } from 'react-router-dom'
import Icon from '../ui/Icon.jsx'
import Button from '../ui/Button.jsx'
import { useAuth } from '../../context/AuthContext.jsx'

const NAV_LINKS = [
  { to: '/services', label: 'Services' },
  { to: '/how-it-works', label: 'How It Works' },
  { to: '/about', label: 'About Us' },
  { to: '/faq', label: 'FAQ' },
]

const MOBILE_TABS = [
  { to: '/', label: 'Home', icon: 'home', end: true },
  { to: '/services', label: 'Services', icon: 'pets' },
  { to: '/faq', label: 'FAQ', icon: 'help' },
  { to: '/booking/service', label: 'Book', icon: 'calendar_month' },
]

export default function TopNavBar() {
  const [menuOpen, setMenuOpen] = useState(false)
  const { user, profile, signOut } = useAuth()
  const navigate = useNavigate()
  const canUseStaffPortal = profile?.role === 'staff' || profile?.role === 'admin'

  const handleSignOut = async () => {
    setMenuOpen(false)
    await signOut()
    navigate('/')
  }

  const accountTab = user
    ? { to: '/account/bookings', label: 'Account', icon: 'person' }
    : { to: '/login', label: 'Sign In', icon: 'login' }

  return (
    <>
      {/* Desktop / tablet top bar */}
      <header className="fixed top-0 w-full z-50 bg-surface/80 backdrop-blur-md shadow-sm">
        <div className="max-w-7xl mx-auto flex justify-between items-center px-margin-mobile md:px-margin-desktop py-base h-20">
          <Link to="/" className="font-display-lg-mobile md:font-display-lg text-display-lg-mobile md:text-display-lg font-bold text-primary">
            TIKA
          </Link>

          <nav className="hidden md:flex space-x-md items-center">
            {NAV_LINKS.map((link) => (
              <NavLink
                key={link.to}
                to={link.to}
                className={({ isActive }) =>
                  `font-body-md text-body-md transition-colors duration-300 ${
                    isActive ? 'text-secondary font-bold border-b-2 border-secondary pb-1' : 'text-on-surface-variant hover:text-secondary'
                  }`
                }
              >
                {link.label}
              </NavLink>
            ))}
          </nav>

          <div className="hidden md:flex items-center gap-sm">
            {user ? (
              <>
                {canUseStaffPortal && (
                  <Link to="/staff" aria-label="Staff Portal" className="font-body-sm text-body-sm text-on-surface-variant hover:text-secondary flex items-center gap-xs">
                    <Icon name="badge" className="text-[20px]" />
                    <span className="hidden lg:inline">Staff Portal</span>
                  </Link>
                )}
                <Link to="/account/bookings" aria-label="My Bookings" className="font-body-sm text-body-sm text-on-surface-variant hover:text-secondary flex items-center gap-xs">
                  <Icon name="person" className="text-[20px]" />
                  <span className="hidden lg:inline">My Bookings</span>
                </Link>
                <button
                  type="button"
                  onClick={handleSignOut}
                  aria-label="Sign out"
                  className="text-on-surface-variant hover:text-secondary p-xs rounded-full"
                >
                  <Icon name="logout" className="text-[20px]" />
                </button>
              </>
            ) : (
              <Link to="/login" aria-label="Sign In" className="font-body-sm text-body-sm text-on-surface-variant hover:text-secondary flex items-center gap-xs">
                <Icon name="login" className="text-[20px]" />
                <span className="hidden lg:inline">Sign In</span>
              </Link>
            )}
            <Button as={Link} to="/booking/service" variant="primary" className="py-3">
              Book an Appointment
            </Button>
          </div>

          <button
            aria-label="Toggle menu"
            aria-expanded={menuOpen}
            className="md:hidden text-primary"
            onClick={() => setMenuOpen((open) => !open)}
          >
            <Icon name={menuOpen ? 'close' : 'menu'} className="text-[32px]" />
          </button>
        </div>

        {menuOpen && (
          <nav className="md:hidden bg-surface border-t border-outline-variant/30 px-margin-mobile py-md flex flex-col gap-sm">
            {NAV_LINKS.map((link) => (
              <NavLink
                key={link.to}
                to={link.to}
                onClick={() => setMenuOpen(false)}
                className={({ isActive }) =>
                  `font-body-md text-body-md py-2 ${isActive ? 'text-secondary font-bold' : 'text-on-surface-variant'}`
                }
              >
                {link.label}
              </NavLink>
            ))}
            <div className="border-t border-outline-variant/30 pt-sm flex flex-col gap-sm">
              {user ? (
                <>
                  <Link to="/account/bookings" onClick={() => setMenuOpen(false)} className="font-body-md text-body-md py-2 text-on-surface-variant">
                    My Bookings
                  </Link>
                  {canUseStaffPortal && (
                    <Link to="/staff" onClick={() => setMenuOpen(false)} className="font-body-md text-body-md py-2 text-on-surface-variant">
                      Staff Portal
                    </Link>
                  )}
                  <button type="button" onClick={handleSignOut} className="font-body-md text-body-md py-2 text-left text-on-surface-variant">
                    Sign Out
                  </button>
                </>
              ) : (
                <Link to="/login" onClick={() => setMenuOpen(false)} className="font-body-md text-body-md py-2 text-on-surface-variant">
                  Sign In
                </Link>
              )}
            </div>
          </nav>
        )}
      </header>

      {/* Mobile bottom tab bar */}
      <nav className="md:hidden fixed bottom-0 left-0 w-full flex justify-around items-center px-2 py-3 shadow-lg bg-surface/95 backdrop-blur-lg z-50">
        {[...MOBILE_TABS, accountTab].map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            end={tab.end}
            className={({ isActive }) =>
              `flex flex-col items-center justify-center px-2 py-1 rounded-full transition-all ${
                isActive ? 'bg-secondary-container text-on-secondary-container' : 'text-on-surface-variant'
              }`
            }
          >
            {({ isActive }) => (
              <>
                <Icon name={tab.icon} filled={isActive} />
                <span className="font-label-bold text-label-bold mt-1">{tab.label}</span>
              </>
            )}
          </NavLink>
        ))}
      </nav>
    </>
  )
}
