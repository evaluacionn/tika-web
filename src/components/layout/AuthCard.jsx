import PublicLayout from './PublicLayout.jsx'
import Icon from '../ui/Icon.jsx'

/** Centered card used by the sign-in / sign-up / password screens. */
export default function AuthCard({ icon = 'pets', title, subtitle, children, footer }) {
  return (
    <PublicLayout>
      <section className="px-margin-mobile py-xl flex justify-center">
        <div className="w-full max-w-md bg-surface-container-lowest rounded-xl ambient-shadow border border-surface-variant p-md md:p-lg">
          <div className="flex flex-col items-center text-center gap-xs mb-md">
            <div className="w-14 h-14 rounded-full bg-primary-container flex items-center justify-center mb-xs">
              <Icon name={icon} filled className="text-on-primary-container text-[28px]" />
            </div>
            <h1 className="font-headline-md text-headline-md text-primary">{title}</h1>
            {subtitle && <p className="font-body-md text-body-md text-on-surface-variant">{subtitle}</p>}
          </div>
          {children}
          {footer && <div className="mt-md pt-md border-t border-surface-variant text-center">{footer}</div>}
        </div>
      </section>
    </PublicLayout>
  )
}
