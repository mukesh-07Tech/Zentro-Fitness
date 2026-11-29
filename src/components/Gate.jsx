import { Link } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTenant } from '../contexts/TenantContext';
import { Badge, Spinner } from './ui.jsx';
import { STATUS_LABEL, limitLevel, limitPct, subscriptionNotice } from '../lib/entitlements';

export const prettyFeature = (k) => String(k || '').split('.').map((p) => p.replace(/_/g, ' ')).map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(': ');

// Hide a piece of UI (button, widget) unless the gym has the feature. Hiding is a convenience; the server enforces the same rule.
export function Feature({ f, children, fallback = null }) {
  const t = useTenant();
  return t?.has(f) ? children : fallback;
}

export function UpgradeNotice({ keys }) {
  const { role } = useAuth();
  const t = useTenant();
  const list = [].concat(keys || []);
  return (
    <div className="pg"><div className="card panel" style={{ maxWidth: 620, margin: '40px auto', padding: 28 }}>
      <div className="row" style={{ gap: 12, alignItems: 'center' }}><Lock size={22} /><h3>Not included in your plan</h3></div>
      <p className="mut" style={{ marginTop: 12 }}>
        {list.length ? `${prettyFeature(list[0])}${list.length > 1 ? ' and related features are' : ' is'} not available for ${t?.gym?.name || 'your gym'}${t?.sub?.plan_name ? ` on the ${t.sub.plan_name} plan` : ''}.` : 'This area is not available for your gym.'}
      </p>
      <p className="mut">{role === 'admin' ? 'You can compare plans or request an upgrade from the Subscription page.' : 'Please ask your gym administrator if you need access to this.'}</p>
      {role === 'admin' && <div className="row" style={{ marginTop: 16 }}><Link className="btn p sm" to="/admin/subscription">View plans</Link></div>}
    </div></div>
  );
}

// Route guard: direct URL access to a feature the gym does not have shows the upgrade message instead of the page.
export function FeatureRoute({ f, children }) {
  const t = useTenant();
  if (!f) return children;
  if (t.loading && !t.data) return <Spinner />;
  if (t.error && !t.data) return <div className="pg"><div className="box">Could not check your plan permissions: {t.error} <button className="btn sm" onClick={t.refresh}>Retry</button></div></div>;
  if (t.isPlatform || t.hasAny(f)) return children;
  return <UpgradeNotice keys={f} />;
}

// Banners for gym admins: subscription state and limits that are close to or at their cap.
export function Banners() {
  const { role } = useAuth();
  const t = useTenant();
  if (role !== 'admin' || !t?.data?.gym) return null;
  const notice = subscriptionNotice(t.sub);
  const hot = Object.entries(t.limits).filter(([, l]) => ['high', 'limit'].includes(l.level) || limitLevel(l, t.thresholds) === 'limit').slice(0, 3);
  if (!notice && !hot.length) return null;
  return (
    <div style={{ padding: '10px 20px 0' }}>
      {notice && <div className={'box ' + notice.tone} role="status">{notice.text} <Link to="/admin/subscription">Manage subscription</Link></div>}
      {hot.map(([k, l]) => <div key={k} className={'box ' + (l.level === 'limit' ? 'bad' : 'warn')} role="status" style={{ marginTop: 8 }}>
        {k.replace(/_/g, ' ')}: {limitPct(l)}% of your plan limit used{l.level === 'limit' ? '. New additions of this kind are blocked until you upgrade.' : '.'} <Link to="/admin/subscription">View usage</Link></div>)}
    </div>
  );
}

// Full-page block for a gym that FORGE HQ has suspended or archived.
export function GymBlocked() {
  const { signOut } = useAuth();
  const t = useTenant();
  return (
    <div className="authwrap"><div className="authbox card">
      <img src="/logo.png" alt="ZENTRO FITNESS" height="40" /><h2>Account unavailable</h2>
      <p className="mut">{t.gym?.name || 'This gym'} is currently {t.gym?.status}. Your data is safe. Please contact the gym or ZENTRO support.</p>
      <div className="row"><button className="btn" onClick={signOut}>Sign out</button></div>
    </div></div>
  );
}

export const StatusBadge = ({ status }) => <Badge tone={{ active: 'ok', trial: 'ok', pending_payment: 'warn', past_due: 'warn', grace_period: 'warn', payment_failed: 'bad', expired: 'bad', suspended: 'bad', cancelled: '' }[status] || ''}>{STATUS_LABEL[status] || status}</Badge>;
