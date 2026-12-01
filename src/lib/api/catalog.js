import { supabase } from '../supabase.js'
import { formatPriceShort } from '../format.js'

const SERVICE_COLUMNS =
  'id, slug, name, tagline, price, duration_minutes, duration_label, duration_short, badge, features, is_active, sort_order'

// Database row -> the shape the existing UI components already use
// (`id` is the slug, as in the former src/data/services.js).
export function mapService(row) {
  return {
    id: row.slug,
    dbId: row.id,
    slug: row.slug,
    name: row.name,
    tagline: row.tagline,
    price: Number(row.price),
    priceLabel: `Starting at ${formatPriceShort(row.price)}`,
    duration: row.duration_label,
    durationShort: row.duration_short,
    durationMinutes: row.duration_minutes,
    badge: row.badge,
    features: row.features ?? [],
    isActive: row.is_active,
    sortOrder: row.sort_order,
  }
}

function requireClient() {
  if (!supabase) throw new Error('The booking service is not configured.')
  return supabase
}

export async function fetchActiveServices() {
  const { data, error } = await requireClient()
    .from('services')
    .select(SERVICE_COLUMNS)
    .eq('is_active', true)
    .order('sort_order')
  if (error) throw error
  return data.map(mapService)
}

// Admin only: RLS returns inactive services to admins as well.
export async function fetchAllServices() {
  const { data, error } = await requireClient().from('services').select(SERVICE_COLUMNS).order('sort_order')
  if (error) throw error
  return data.map(mapService)
}

export async function createService(values) {
  const { data, error } = await requireClient().from('services').insert(values).select(SERVICE_COLUMNS).single()
  if (error) throw error
  return mapService(data)
}

export async function updateService(dbId, values) {
  const { data, error } = await requireClient()
    .from('services')
    .update(values)
    .eq('id', dbId)
    .select(SERVICE_COLUMNS)
    .single()
  if (error) throw error
  return mapService(data)
}

// Only succeeds for services that were never booked (FK RESTRICT).
export async function deleteService(dbId) {
  const { error, count } = await requireClient().from('services').delete({ count: 'exact' }).eq('id', dbId)
  if (error) throw error
  if (count === 0) throw new Error('The service could not be deleted.')
}
