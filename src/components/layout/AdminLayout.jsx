import StaffTopBar from './StaffTopBar.jsx'

/** Shell for the admin screens, sharing the staff portal header. */
export default function AdminLayout({ title, subtitle, actions, children }) {
  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface">
      <StaffTopBar />
      <main className="max-w-[1400px] w-full mx-auto pt-24 flex-1 px-margin-mobile md:px-margin-desktop pb-xl">
        <header className="mb-md flex flex-col sm:flex-row sm:justify-between sm:items-end gap-sm border-b border-surface-variant pb-sm">
          <div>
            <h1 className="font-headline-md text-headline-md text-primary">{title}</h1>
            {subtitle && <p className="font-body-sm text-body-sm text-on-surface-variant">{subtitle}</p>}
          </div>
          {actions}
        </header>
        {children}
      </main>
    </div>
  )
}
