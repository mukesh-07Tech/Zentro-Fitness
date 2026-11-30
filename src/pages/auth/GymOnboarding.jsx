import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { supabase, q, niceError } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useTenant } from '../../contexts/TenantContext.jsx';
import { PasswordInput, Spinner, Tabs, useAsync, useToast } from '../../components/ui.jsx';
import PlanComparison from '../../components/PlanComparison.jsx';
import { VerifyBox } from './Auth.jsx';

const Box = ({ title, children, footer, wide }) => (
  <div className="authwrap">
    <div className="authbox card" style={wide ? { maxWidth: 760 } : undefined}>
      <a href="/" style={{ display: 'flex', justifyContent: 'center', width: '100%', marginBottom: 6 }}>
        <img src="/logo.png" alt="ZENTRO FITNESS" height="40" style={{ maxWidth: '100%', height: 'auto', maxHeight: 40, objectFit: 'contain' }} />
      </a>
      <h2 style={{ textAlign: 'center' }}>{title}</h2>
      {children}
      {footer && <div className="mut" style={{ marginTop: 14, textAlign: 'center', overflowWrap: 'anywhere' }}>{footer}</div>}
    </div>
  </div>
);
const F = ({ label, ...p }) => (<label>{label}<input {...p} /></label>);

// Public pricing: only public plans and features flagged for public listing. Internal features never leave the database.
export function Pricing() {
  const [cycle, setCycle] = useState('monthly');
  const st = useAsync(() => q(supabase.rpc('public_pricing')), []);
  return (
    <div className="authwrap" style={{ alignItems: 'flex-start' }}><div className="authbox card" style={{ maxWidth: 1100, width: '100%' }}>
      <img src="/logo.png" alt="ZENTRO FITNESS" height="40" /><h2>Plans and pricing</h2>
      {st.loading && !st.data ? <Spinner /> : st.error ? <div className="box">{st.error}</div> : (<>
        <Tabs tabs={[['monthly', 'Monthly'], ['annual', 'Annual']]} value={cycle} onChange={setCycle} />
        <PlanComparison plans={st.data.plans} features={st.data.features} resources={st.data.resources} cycle={cycle} currency={st.data.currency} />
        <div className="row" style={{ marginTop: 18 }}><Link className="btn p" to="/register/gym">Register your gym</Link><Link className="btn" to="/login">Sign in</Link></div>
      </>)}
    </div></div>
  );
}

// Step 1 of gym onboarding: create the owner's account. It has NO gym and NO role until an application is approved or an invite is redeemed.
export function GymSignup() {
  const [f, setF] = useState({}); const [errs, setErrs] = useState({}); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [done, setDone] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setErr('');
    const v = {};
    if ((f.password || '').length < 8) v.password = 'Use at least 8 characters.';
    if (f.password !== f.confirm) v.confirm = 'The passwords do not match.';
    setErrs(v); if (Object.keys(v).length) return;
    setBusy(true);
    const { error } = await supabase.auth.signUp({ email: f.email.trim(), password: f.password, options: { emailRedirectTo: location.origin + '/app/', data: { signup_kind: 'gym_owner', full_name: f.full_name, phone: f.phone } } });
    setBusy(false);
    if (error) setErr(error.message); else setDone(true);
  };
  if (done) return (
    <Box title="Owner account created" footer={<Link to="/login">Go to sign in</Link>}>
      <p className="mut">Your gym owner account has been created! No email verification is required. You can sign in immediately to set up your gym and submit your application for platform admin approval.</p>
      <div className="row" style={{ marginTop: 14 }}>
        <Link className="btn p" to="/login">Sign in now</Link>
      </div>
    </Box>);
  return (
    <Box title="Register your gym" footer={<>Already registered? <Link to="/login">Sign in</Link> · <Link to="/pricing">See plans</Link></>}>
      <form onSubmit={submit}>
        <F label="Your full name" required value={f.full_name || ''} onChange={set('full_name')} autoComplete="name" />
        <div className="fgrid"><F label="Email" type="email" required value={f.email || ''} onChange={set('email')} autoComplete="email" /><F label="Phone (with country code)" type="tel" required placeholder="+91…" value={f.phone || ''} onChange={set('phone')} autoComplete="tel" /></div>
        <PasswordInput label="Password (min 8 characters)" autoComplete="new-password" value={f.password || ''} onChange={set('password')} error={errs.password} />
        <PasswordInput label="Confirm password" autoComplete="new-password" value={f.confirm || ''} onChange={set('confirm')} error={errs.confirm} />
        {err && <div className="err" role="alert">{err}</div>}
        <button className="btn p" disabled={busy}>{busy ? 'Creating account…' : 'Create owner account'}</button>
      </form>
    </Box>
  );
}

// Step 2 (after sign-in, no gym yet): apply for a gym, or redeem an invite code issued by FORGE HQ.
export function GymSetup() {
  const { session, profile, loading, signOut, refresh } = useAuth();
  const tenant = useTenant();
  const nav = useNavigate(); const toast = useToast();
  const [tab, setTab] = useState('apply'); const [busy, setBusy] = useState(false); const [f, setF] = useState({ billing_cycle: 'monthly' }); const [code, setCode] = useState('');
  const apps = useAsync(() => (session ? q(supabase.from('gym_applications').select('*').order('created_at', { ascending: false }).limit(5)) : []), [session?.user?.id]);
  const pricing = useAsync(() => q(supabase.rpc('public_pricing')), []);
  if (loading) return <Spinner />;
  if (!session) return <Navigate to="/login" replace />;
  if (tenant?.isPlatform) return <Navigate to="/hq" replace />;
  if (profile?.gym_id) return <Navigate to="/" replace />;
  const last = apps.data?.[0];
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const done = async () => { await refresh(); await tenant.refresh(); nav('/'); };
  const apply = async (e) => {
    e.preventDefault(); setBusy(true);
    try {
      await q(supabase.rpc('submit_gym_application', { p: { ...f, owner_name: f.owner_name || profile?.full_name, owner_email: f.owner_email || profile?.email, owner_phone: f.owner_phone || profile?.phone } }));
      toast('Application submitted'); apps.reload(); await refresh(); await tenant.refresh();
    } catch (x) { toast(niceError(x)); } finally { setBusy(false); }
  };
  const redeem = async (e) => {
    e.preventDefault(); setBusy(true);
    const cleanCode = code.trim().replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (cleanCode.length !== 7) {
      toast('Please enter the complete 7-character invitation code (e.g., A7K9P2X).');
      setBusy(false);
      return;
    }
    try { await q(supabase.rpc('redeem_gym_invite', { p_code: cleanCode })); toast('Welcome. Your gym is ready.'); await done(); }
    catch (x) { toast(niceError(x)); } finally { setBusy(false); }
  };
  if (last?.status === 'pending') return (
    <Box title="Application under review" footer={<button className="btn sm" onClick={signOut}>Sign out</button>}>
      <p className="mut">Thank you. ZENTRO HQ is reviewing <b>{last.gym_name}</b>. You will get a notification and an email when it is approved.</p>
      <button className="btn" onClick={done}>Check again</button>
    </Box>);
  return (
    <Box wide title="Set up your gym" footer={<button className="btn sm" onClick={signOut}>Sign out</button>}>
      {last?.status === 'rejected' && <div className="box bad">Your last application was not approved{last.rejection_reason ? `: ${last.rejection_reason}` : '.'} You can apply again.</div>}
      <Tabs tabs={[['apply', 'Apply for a gym'], ['invite', 'I have an invite code']]} value={tab} onChange={setTab} />
      {tab === 'invite' ? (
        <form onSubmit={redeem}>
          <label>
            7-Character Invitation Code
            <input
              required
              maxLength={7}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase())}
              placeholder="e.g. A7K9P2X"
              style={{ textTransform: 'uppercase', fontFamily: 'monospace', letterSpacing: '0.15em', fontWeight: 700, fontSize: '1.2rem', padding: '10px 14px' }}
              autoComplete="off"
              spellCheck="false"
            />
          </label>
          <p className="mut"><small>Invite codes are exactly 7 alphanumeric characters, bound to your email address, and expire after 14 days.</small></p>
          <button className="btn p" disabled={busy || code.trim().length !== 7}>{busy ? 'Checking…' : 'Join my gym'}</button>
        </form>
      ) : (
        <form onSubmit={apply}>
          <div className="fgrid">
            <F label="Gym name" required value={f.gym_name || ''} onChange={set('gym_name')} />
            <F label="Legal / business name" value={f.legal_name || ''} onChange={set('legal_name')} />
            <F label="Owner name" required value={f.owner_name ?? profile?.full_name ?? ''} onChange={set('owner_name')} />
            <F label="Contact phone" type="tel" value={f.owner_phone ?? profile?.phone ?? ''} onChange={set('owner_phone')} />
            <F label="Address" className="wide" value={f.address || ''} onChange={set('address')} />
            <F label="City" value={f.city || ''} onChange={set('city')} /><F label="State" value={f.state || ''} onChange={set('state')} />
            <F label="Postal code" value={f.postal_code || ''} onChange={set('postal_code')} /><F label="GST number (optional)" value={f.gst_number || ''} onChange={set('gst_number')} />
            <F label="Website (optional)" value={f.website || ''} onChange={set('website')} />
            <label>Preferred gym code (optional)<input value={f.desired_slug || ''} onChange={set('desired_slug')} placeholder="e.g. iron-house" autoCapitalize="none" /><small className="mut">Members use it to join your gym.</small></label>
            <label>Plan<select value={f.plan_id || ''} onChange={set('plan_id')} required><option value="">Choose a plan…</option>{(pricing.data?.plans || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            <label>Billing<select value={f.billing_cycle} onChange={set('billing_cycle')}><option value="monthly">Monthly</option><option value="annual">Annual</option></select></label>
            <label className="wide">Anything we should know?<textarea rows="3" value={f.message || ''} onChange={set('message')} /></label>
          </div>
          <p className="mut"><small>{pricing.data?.onboarding_mode === 'payment' ? 'Your plan starts after the first payment.' : 'Your plan starts with a free trial.'} <Link to="/pricing" target="_blank">Compare plans</Link></small></p>
          <button className="btn p" disabled={busy}>{busy ? 'Submitting…' : 'Submit application'}</button>
        </form>
      )}
    </Box>
  );
}
