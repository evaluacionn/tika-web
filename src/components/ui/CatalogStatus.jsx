import LoadingState from './LoadingState.jsx'
import Alert from './Alert.jsx'
import { useServices } from '../../context/ServicesContext.jsx'

/**
 * Loading / error / empty states shared by every view of the service
 * catalog. Renders `children` only when there is something to show.
 */
export default function CatalogStatus({ children }) {
  const { services, loading, error, reload } = useServices()

  if (loading) return <LoadingState label="Loading services…" />
  if (error) {
    return (
      <Alert
        tone="error"
        action={
          <button type="button" onClick={reload} className="font-label-bold text-label-bold underline whitespace-nowrap">
            Try again
          </button>
        }
      >
        {error}
      </Alert>
    )
  }
  if (services.length === 0) {
    return <Alert tone="info">No services are available for booking right now. Please check back soon.</Alert>
  }
  return children
}
