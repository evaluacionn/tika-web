import { supabase } from '../supabase.js'

const PROFILE_COLUMNS = 'id, full_name, email, phone, role, is_active'
const PET_COLUMNS = 'id, name, breed, age_years, size, temperament, notes, created_at'

// --- profile ------------------------------------------------------------

// Own role + active flag, readable even when the account is deactivated.
export async function getMyAccess() {
  const { data, error } = await supabase.rpc('get_my_access')
  if (error) throw error
  return data?.[0] ?? null
}

export async function fetchMyProfile(userId) {
  const { data, error } = await supabase.from('profiles').select(PROFILE_COLUMNS).eq('id', userId).single()
  if (error) throw error
  return data
}

// Only full_name and phone are writable (column GRANT); role/email are not.
export async function updateMyProfile(userId, { fullName, phone }) {
  const { data, error } = await supabase
    .from('profiles')
    .update({ full_name: fullName.trim(), phone: phone.trim() || null })
    .eq('id', userId)
    .select(PROFILE_COLUMNS)
    .single()
  if (error) throw error
  return data
}

// --- pets -----------------------------------------------------------------

// Form values (strings, '' for empty) -> columns accepted by the database.
export function petToRow(pet) {
  return {
    name: pet.name.trim(),
    breed: pet.breed?.trim() || null,
    age_years: pet.age === '' || pet.age == null ? null : Number(pet.age),
    size: pet.size,
    temperament: pet.temperament || null,
    notes: pet.notes?.trim() || null,
  }
}

export function rowToPet(row) {
  return {
    id: row.id,
    name: row.name,
    breed: row.breed ?? '',
    age: row.age_years == null ? '' : String(Number(row.age_years)),
    size: row.size,
    temperament: row.temperament ?? '',
    notes: row.notes ?? '',
  }
}

export async function listMyPets(userId) {
  const { data, error } = await supabase.from('pets').select(PET_COLUMNS).eq('owner_id', userId).order('created_at')
  if (error) throw error
  return data.map(rowToPet)
}

// owner_id defaults to auth.uid() in the database; it is never sent.
export async function createPet(pet) {
  const { data, error } = await supabase.from('pets').insert(petToRow(pet)).select(PET_COLUMNS).single()
  if (error) throw error
  return rowToPet(data)
}

// Returns null if the pet is not visible/editable anymore (RLS).
export async function updatePet(petId, pet) {
  const { data, error } = await supabase.from('pets').update(petToRow(pet)).eq('id', petId).select(PET_COLUMNS)
  if (error) throw error
  return data[0] ? rowToPet(data[0]) : null
}

// Fails with a FK error if the pet has any booking (history is kept).
export async function deletePet(petId) {
  const { error, count } = await supabase.from('pets').delete({ count: 'exact' }).eq('id', petId)
  if (error) throw error
  if (count === 0) throw new Error('The pet could not be deleted.')
}
