import { supabase, q } from '../../lib/supabase';
import { Async, Badge, useAsync } from '../../components/ui.jsx';
import Crud from './Crud.jsx';
import { fmtDT, inr } from '../../lib/util';

export const Plans = () => (
  <Crud table="membership_plans" title="Membership plans" intro="Plans are shown on the public website data and in client sign-up. Deactivate instead of deleting so history stays intact."
    cols={[{ label: 'Plan', key: 'name' }, { label: 'Price', render: (p) => inr(p.price_inr) }, { label: 'Days', key: 'duration_days' }, { label: 'Trainer access', render: (p) => (p.trainer_access ? 'Yes' : 'No') }, { label: 'Benefits', render: (p) => (p.benefits || []).join(', ') }, { label: 'Status', render: (p) => <Badge tone={p.is_active ? 'ok' : ''}>{p.is_active ? 'Active' : 'Inactive'}</Badge> }]}
    fields={[{ name: 'name', label: 'Name', required: true }, { name: 'price_inr', label: 'Price (₹)', type: 'number', required: true }, { name: 'duration_days', label: 'Duration (days)', type: 'number', required: true }, { name: 'benefits', label: 'Benefits (comma separated)', type: 'list' }, { name: 'facilities', label: 'Facilities (comma separated)', type: 'list' }, { name: 'trainer_access', label: 'Trainer access', type: 'bool', hint: 'Includes trainer access' }, { name: 'is_active', label: 'Active', type: 'bool', default: true, hint: 'Available to new members' }]} />
);

export function Exercises() {
  const cats = useAsync(() => q(supabase.from('exercise_categories').select('*').order('name')), []);
  return (<Async state={cats}>{(c) => (
    <Crud table="exercises" title="Exercise library" select="*,category:exercise_categories(name)"
      intro="Images and videos are stored privately and shown to trainers and clients through short-lived signed links. Images: JPG/PNG/WebP up to 50 MB; videos: MP4/WebM up to 50 MB."
      cols={[{ label: 'Exercise', key: 'name' }, { label: 'Category', render: (e) => e.category?.name }, { label: 'Muscle', key: 'muscle_group' }, { label: 'Level', key: 'difficulty' }, { label: 'Equipment', key: 'equipment' }, { label: 'Media', render: (e) => `${e.image_path ? 'image' : '—'} / ${e.video_path ? 'video' : '—'}` }]}
      fields={[{ name: 'name', label: 'Name', required: true }, { name: 'category_id', label: 'Category', type: 'select', options: c.map((x) => [x.id, x.name]), addLabel: 'Add new category…', addNew: async (name) => { const r = await q(supabase.from('exercise_categories').insert({ name }).select('id').single()); cats.reload(); return r.id; } }, { name: 'muscle_group', label: 'Muscle group' }, { name: 'difficulty', label: 'Difficulty', type: 'select', options: [['beginner', 'Beginner'], ['intermediate', 'Intermediate'], ['advanced', 'Advanced']] }, { name: 'equipment', label: 'Equipment required' },
        { name: 'instructions', label: 'Instructions', type: 'textarea' }, { name: 'image_path', label: 'Image', type: 'file', bucket: 'exercise-media', accept: 'image/jpeg,image/png,image/webp', prefix: 'images' }, { name: 'video_path', label: 'Demonstration video', type: 'file', bucket: 'exercise-media', accept: 'video/mp4,video/webm', prefix: 'videos' }, { name: 'is_active', label: 'Active', type: 'bool', default: true }]} />)}</Async>);
}

export function Foods() {
  const cats = useAsync(() => q(supabase.from('food_items').select('category')), []);
  const opts = [...new Set((cats.data || []).map((r) => r.category).filter(Boolean))].sort().map((c) => [c, c]);
  return (
  <Crud table="food_items" title="Food database" intro="Enter values per 100 g from a trusted source (packaging or a food composition table). Nothing is auto-filled. For ml or serving units, enter a density or serving weight, otherwise those units are refused. Mark foods verified only after checking them."
    beforeSave={async (p, isNew) => (isNew ? { ...p, created_by: (await supabase.auth.getUser()).data.user.id } : p)}
    cols={[{ label: 'Food', key: 'name' }, { label: 'Category', key: 'category' }, { label: 'kcal/100g', key: 'kcal_per_100g' }, { label: 'P', key: 'protein_g' }, { label: 'C', key: 'carbs_g' }, { label: 'F', key: 'fat_g' }, { label: 'Fibre', key: 'fibre_g' }, { label: 'Status', render: (f) => <Badge tone={f.is_verified ? 'ok' : 'warn'}>{f.is_verified ? 'Verified' : 'Unverified'}</Badge> }]}
    fields={[{ name: 'name', label: 'Name', required: true }, { name: 'category', label: 'Category', type: 'select', options: opts, addLabel: 'Add new category…', addNew: async (n) => n }, { name: 'kcal_per_100g', label: 'Calories per 100 g', type: 'number', required: true }, { name: 'protein_g', label: 'Protein g per 100 g', type: 'number', required: true }, { name: 'carbs_g', label: 'Carbohydrates g per 100 g', type: 'number', required: true }, { name: 'fat_g', label: 'Fat g per 100 g', type: 'number', required: true }, { name: 'fibre_g', label: 'Fibre g per 100 g', type: 'number', required: true },
      { name: 'grams_per_serving', label: 'Grams per serving (optional)', type: 'number' }, { name: 'density_g_per_ml', label: 'Density g per ml (optional)', type: 'number' }, { name: 'image_path', label: 'Image', type: 'file', bucket: 'food-images', accept: 'image/jpeg,image/png,image/webp' }, { name: 'is_verified', label: 'Verified', type: 'bool', hint: 'Values checked against a trusted source' }]} />
  );
}

export function Payments() {
  const people = useAsync(() => q(supabase.from('profiles').select('id,full_name').eq('requested_role', 'client').eq('approval_status', 'approved').order('full_name')), []);
  return (<Async state={people}>{(c) => (
    <Crud table="payments" title="Payments" order="paid_at" select="*,client:profiles!payments_client_id_fkey(full_name)" intro="Payment records feed the revenue charts. This app records payments you enter; it does not process card payments."
      beforeSave={async (p, isNew) => (isNew ? { ...p, recorded_by: (await supabase.auth.getUser()).data.user.id } : p)}
      cols={[{ label: 'Client', render: (p) => p.client?.full_name }, { label: 'Amount', render: (p) => inr(p.amount_inr) }, { label: 'Method', key: 'method' }, { label: 'Paid', render: (p) => fmtDT(p.paid_at) }, { label: 'Note', key: 'note' }]}
      fields={[{ name: 'client_id', label: 'Client', type: 'select', required: true, options: c.map((x) => [x.id, x.full_name]) }, { name: 'amount_inr', label: 'Amount (₹)', type: 'number', required: true }, { name: 'method', label: 'Method', type: 'select', required: true, options: [['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['bank', 'Bank transfer'], ['other', 'Other']] }, { name: 'paid_at', label: 'Paid at', type: 'datetime', required: true }, { name: 'note', label: 'Note', wide: true }]} />)}</Async>);
}
