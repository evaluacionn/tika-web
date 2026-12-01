import { supabase } from '../supabase.js'

// Admin only (RLS): every profile.
export async function listProfiles() {
  const { data, error } = await supabase
    .from('profiles')
    .select('id, full_name, email, phone, role, is_active, created_at')
    .order('created_at')
  if (error) throw error
  return data
}

// The only way to change a role or (de)activate an account.
export async function updateUserAccess(userId, role, isActive) {
  const { data, error } = await supabase.rpc('admin_update_user_access', {
    p_user_id: userId,
    p_role: role,
    p_is_active: isActive,
  })
  if (error) throw error
  return data?.[0] ?? null
}
