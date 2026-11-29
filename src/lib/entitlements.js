// Framework-free entitlement helpers. No React, no Supabase: the same file can be reused by any other client (for example a future mobile app).
// The SERVER decides what a gym may use (my_features() / RLS). This file only turns that answer into UI decisions. It never grants anything.

// feature map: { 'tracking.water': 'plan' | 'addon' | 'override' | 'core', ... } as returned by my_features()
export const allowed = (features, keys) => {
  if (!keys || (Array.isArray(keys) && !keys.length)) return true;          // no requirement
  const list = Array.isArray(keys) ? keys : [keys];
  return list.some((k) => Object.prototype.hasOwnProperty.call(features || {}, k));   // ANY of the listed features unlocks it
};

export const filterByFeature = (items, features, pick = (x) => x[3]) => items.filter((x) => allowed(features, pick(x)));

export function limitLevel(l, thresholds = { warning: 75, high: 90, limit: 100 }) {
  if (!l || l.unlimited) return 'ok';
  const pct = l.limit ? (l.used / l.limit) * 100 : (l.used > 0 ? 100 : 0);
  if (pct >= thresholds.limit) return 'limit';
  if (pct >= thresholds.high) return 'high';
  if (pct >= thresholds.warning) return 'warning';
  return 'ok';
}
export const limitPct = (l) => (!l || l.unlimited ? 0 : l.limit ? Math.min(100, Math.round((l.used / l.limit) * 100)) : (l.used > 0 ? 100 : 0));
export const limitText = (l, unit = '') => (!l ? '—' : l.unlimited ? `${fmtNum(l.used)}${unit} used (unlimited)` : `${fmtNum(l.used)} of ${fmtNum(l.limit)}${unit}`);
export const fmtNum = (n) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
export const fmtStorage = (mb) => (mb == null ? '—' : mb >= 1024 ? `${(mb / 1024).toFixed(mb % 1024 ? 1 : 0)} GB` : `${fmtNum(mb)} MB`);

export const daysLeft = (iso, now = Date.now()) => (iso ? Math.ceil((new Date(iso).getTime() - now) / 86400000) : null);

export const STATUS_LABEL = {
  trial: 'Trial', active: 'Active', pending_payment: 'Pending payment', payment_failed: 'Payment failed', past_due: 'Past due',
  grace_period: 'Grace period', expired: 'Expired', suspended: 'Suspended', cancelled: 'Cancelled',
};
export const statusTone = (s) => ({ active: 'ok', trial: 'ok', pending_payment: 'warn', past_due: 'warn', grace_period: 'warn', payment_failed: 'bad', expired: 'bad', suspended: 'bad', cancelled: 'off' }[s] || '');

// What banner (if any) a gym admin should see about the subscription itself.
export function subscriptionNotice(sub, now = Date.now()) {
  if (!sub) return { tone: 'bad', text: 'This gym has no subscription. Contact ZENTRO HQ.' };
  const d = daysLeft(sub.trial_ends_at, now);
  switch (sub.status) {
    case 'trial': return d != null && d <= 7 ? { tone: 'warn', text: `Your trial ends in ${Math.max(d, 0)} day${d === 1 ? '' : 's'}.` } : null;
    case 'pending_payment': return { tone: 'warn', text: 'Payment is needed to activate your plan features.' };
    case 'payment_failed': return { tone: 'bad', text: 'Your last payment failed. Update your payment to avoid losing features.' };
    case 'past_due': return { tone: 'warn', text: 'Your subscription payment is overdue.' };
    case 'grace_period': return { tone: 'bad', text: `Grace period: plan features will be restricted ${sub.grace_ends_at ? 'on ' + new Date(sub.grace_ends_at).toLocaleDateString('en-IN') : 'soon'}.` };
    case 'expired': return { tone: 'bad', text: 'Your subscription has expired. Plan features are restricted and your data is safe. Renew to restore access.' };
    case 'suspended': return { tone: 'bad', text: 'Your subscription is suspended. Contact ZENTRO HQ support.' };
    case 'cancelled': return { tone: 'bad', text: 'Your subscription is cancelled. Plan features are restricted.' };
    default: return sub.cancel_at_period_end ? { tone: 'warn', text: 'Your subscription is set to end at the close of the current period.' } : null;
  }
}

// Which routes need which features. Sidebar links and route guards both read the SAME table, and so does the server (RLS), so the layers cannot drift apart silently.
export const ROUTE_FEATURES = {
  '/admin/approvals': ['clients.registration', 'trainers.profiles'],
  '/admin/clients': 'clients.profiles', '/admin/trainers': 'trainers.profiles', '/admin/plans': 'clients.memberships', '/admin/payments': 'management.payments',
  '/admin/exercises': ['workouts.exercise_library', 'workouts.plans'], '/admin/foods': ['nutrition.meals', 'nutrition.plans'],
  '/admin/attendance': ['attendance.history', 'attendance.qr_checkin', 'attendance.qr_checkout'], '/admin/qr': ['attendance.qr_checkin', 'attendance.qr_checkout'],
  '/admin/handovers': 'trainers.transfer', '/admin/calendar': 'management.calendar', '/admin/reports': ['reports.basic', 'reports.advanced', 'reports.daily'],
  '/trainer/requests': 'trainers.assignment', '/trainer/clients': 'trainers.assignment', '/trainer/workouts': 'workouts.plans', '/trainer/nutrition': 'nutrition.plans',
  '/trainer/targets': ['tracking.water', 'tracking.sleep', 'tracking.steps', 'communication.reminders'], '/trainer/attendance': ['attendance.qr_checkin', 'attendance.qr_checkout'],
  '/trainer/calendar': 'management.calendar', '/trainer/handovers': 'trainers.transfer', '/trainer/reports': ['reports.basic', 'reports.advanced', 'reports.daily'],
  '/client/trainer': 'trainers.assignment', '/client/membership': 'clients.memberships', '/client/workout': 'workouts.plans', '/client/diet': 'nutrition.plans',
  '/client/water': 'tracking.water', '/client/sleep': 'tracking.sleep', '/client/steps': 'tracking.steps', '/client/weight': ['tracking.weight', 'tracking.measurements'],
  '/client/scan': ['attendance.qr_checkin', 'attendance.qr_checkout'], '/client/calendar': 'management.calendar', '/client/progress': ['clients.progress_tracking', 'tracking.progress_charts'],
  '/client/reports': 'reports.daily',
};
export const featuresForPath = (path) => ROUTE_FEATURES[path] || null;

export const money = (n, cur = 'INR') => new Intl.NumberFormat('en-IN', { style: 'currency', currency: cur || 'INR', maximumFractionDigits: 2 }).format(Number(n || 0));
export const limitLabel = (l, unit) => (!l ? 'Not included' : l.unlimited ? 'Unlimited' : unit === 'MB' ? fmtStorage(l.limit) : fmtNum(l.limit));
