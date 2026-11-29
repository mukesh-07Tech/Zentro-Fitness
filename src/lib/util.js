import { supabase } from './supabase';

export const TZ = 'Asia/Kolkata';
const ymdFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ });
export const ymd = (d = new Date()) => ymdFmt.format(d);
export const todayStr = () => ymd(new Date());
export const daysAgoStr = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return ymd(d); };
export const fmtDT = (v) => (v ? new Date(v).toLocaleString('en-IN', { timeZone: TZ, dateStyle: 'medium', timeStyle: 'short' }) : '—');
export const fmtD = (v) => (v ? new Date(v + (String(v).length === 10 ? 'T00:00:00+05:30' : '')).toLocaleDateString('en-IN', { timeZone: TZ, dateStyle: 'medium' }) : '—');
export const fmtT = (v) => (v ? new Date(v).toLocaleTimeString('en-IN', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }) : '');
export const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');
export const hrs = (min) => (min == null ? '—' : (min / 60).toFixed(1) + ' h');
export const toLocalInput = (iso) => { if (!iso) return ''; const d = new Date(iso); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
export const isoFromLocal = (v) => (v ? new Date(v).toISOString() : null);

// Group rows by calendar day and sum a value.
export function byDay(rows, dateKey, valFn = () => 1) {
  const m = new Map();
  rows.forEach((r) => { const k = String(r[dateKey]).slice(0, 10); m.set(k, (m.get(k) || 0) + valFn(r)); });
  return [...m.entries()].sort().map(([date, value]) => ({ date, value }));
}
export const byMonth = (rows, dateKey) => { const m = new Map(); rows.forEach((r) => { const k = String(r[dateKey]).slice(0, 7); m.set(k, (m.get(k) || 0) + 1); }); return [...m.entries()].sort().map(([date, value]) => ({ date, value })); };

export async function signedMap(bucket, paths) {
  const list = [...new Set(paths.filter(Boolean))];
  if (!list.length) return {};
  const { data } = await supabase.storage.from(bucket).createSignedUrls(list, 3600);
  const m = {}; (data || []).forEach((d) => { if (d.signedUrl) m[d.path] = d.signedUrl; });
  return m;
}
export async function upload(bucket, file, prefix) {
  const ext = file.name.split('.').pop().toLowerCase().replace(/[^a-z0-9]/g, '');
  const path = `${prefix}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from(bucket).upload(path, file, { contentType: file.type });
  if (error) throw error;
  return path;
}
