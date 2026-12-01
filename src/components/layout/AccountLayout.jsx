import { NavLink } from 'react-router-dom'
import PublicLayout from './PublicLayout.jsx'
import Icon from '../ui/Icon.jsx'
import Alert from '../ui/Alert.jsx'
import { useAuth } from '../../context/AuthContext.jsx'

const TABS = [
  { to: '/account/bookings', label: 'My Bookings', icon: 'calendar_month' },
  { to: '/account/pets', label: 'My Pets', icon: 'pets' },
  { to: '/account/profile', label: 'Profile', icon: 'person' },
]

/** Customer area shell: public header/footer + account tabs. */
export default function AccountLayout({ children }) {
  const { profile, notice, clearNotice } = useAuth()
  return (
    <PublicLayout>
      <section className="max-w-max-width mx-auto px-margin-mobile md:px-margin-desktop py-lg w-full">
        <div className="mb-md">
          <h1 className="font-display-lg-mobile text-display-lg-mobile text-primary">My Account</h1>
          <p className="font-body-md text-body-md text-on-surface-variant">
            {profile?.full_name ? `Welcome back, ${profile.full_name.split(' ')[0]}.` : 'Welcome back.'}
          </p>
        </div>
        <nav aria-label="Account sections" className="flex gap-xs overflow-x-auto hide-scrollbar border-b border-surface-variant mb-lg">
          {TABS.map((tab) => (
            <NavLink
              key={tab.to}
              to={tab.to}
              className={({ isActive }) =>
                `flex items-center gap-xs px-sm py-sm font-body-md text-body-md whitespace-nowrap border-b-2 -mb-px transition-colors ${
                  isActive ? 'border-secondary text-secondary font-bold' : 'border-transparent text-on-surface-variant hover:text-secondary'
                }`
              }
            >
              <Icon name={tab.icon} className="text-[20px]" />
              {tab.label}
            </NavLink>
          ))}
        </nav>
        {notice && (
          <Alert
            tone={notice.tone}
            className="mb-md"
            action={
              <button type="button" aria-label="Dismiss" onClick={clearNotice}>
                <Icon name="close" className="text-[18px]" />
              </button>
            }
          >
            {notice.message}
          </Alert>
        )}
        {children}
      </section>
    </PublicLayout>
  )
}
