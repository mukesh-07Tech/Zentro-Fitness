import { supabase } from './supabase';
import { signedMap } from './util';

// Latest profile picture of a user as a short-lived signed URL (or null).
export async function loadAvatar(uid) {
  const { data } = await supabase.storage.from('avatars').list(uid, { limit: 1, sortBy: { column: 'created_at', order: 'desc' } });
  if (!data?.[0]) return null;
  const m = await signedMap('avatars', [`${uid}/${data[0].name}`]);
  return Object.values(m)[0] || null;
}
export const initials = (name) => (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase();
