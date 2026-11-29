import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { PasswordInput, Spinner, useToast } from '../../components/ui.jsx';

function Box({ title, children, footer }) {
  return (
    <div className="authwrap"><div className="authbox card">
      <a href="/"><img src="/logo.png" alt="ZENTRO FITNESS" height="40" /></a><h2>{title}</h2>{children}
      {footer && <div className="mut" style={{ fontSize: '.9rem' }}>{footer}</div>}
    </div></div>
  );
}
const F = ({ label, ...p }) => (<label>{label}<input {...p} /></label>);

// Email verification: enter the 6-digit code from the email, or open the link in it. Resend is rate limited to once a minute.
export function VerifyBox({ email: initial, locked }) {
  const nav = useNavigate(); const toast = useToast();
  const [email, setEmail] = useState(initial || ''); const [code, setCode] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [cool, setCool] = useState(0);
  useEffect(() => { if (cool <= 0) return undefined; const t = setTimeout(() => setCool(cool - 1), 1000); return () => clearTimeout(t); }, [cool]);
  const verify = async (e) => {
    e.preventDefault(); setErr(''); setBusy(true);
    const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'signup' });
    setBusy(false);
    if (error) setErr(error.message.includes('expired') || error.message.includes('invalid') ? 'That code is wrong or has expired. Request a new one.' : error.message); else { toast('Email verified'); nav('/'); }
  };
  const resend = async () => {
    setErr(''); const { error } = await supabase.auth.resend({ type: 'signup', email: email.trim() });
    if (error) setErr(error.message); else { toast('A new email is on its way'); setCool(60); }
  };
  return (
    <form onSubmit={verify}>
      {!locked && <F label="Email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />}
      <F label="6-digit code from the email" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,8}" maxLength={8} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
      {err && <div className="err" role="alert">{err}</div>}
      <button className="btn p" disabled={busy || code.length < 6}>{busy ? 'Verifying…' : 'Verify email'}</button>
      <button type="button" className="btn" disabled={cool > 0 || !email} onClick={resend}>{cool > 0 ? `Resend in ${cool}s` : 'Resend email'}</button>
      <p className="legend">You can also click the link in the email. Check your spam folder if it does not arrive.</p>
    </form>
  );
}

export function VerifyEmail() {
  const { session, user, loading } = useAuth(); const [sp] = useSearchParams();
  if (loading) return <Spinner />;
  if (session && user?.email_confirmed_at) return <Navigate to="/" replace />;
  return (<Box title="Verify your email" footer={<Link to="/login">Back to sign in</Link>}><VerifyBox email={user?.email || sp.get('email') || ''} locked={!!user?.email} /></Box>);
}

export function Login() {
  const nav = useNavigate();
  const { session, loading } = useAuth();
  const [f, setF] = useState({ email: '', password: '' });
  const [err, setErr] = useState(''); const [unverified, setUnverified] = useState(false); const [busy, setBusy] = useState(false);
  if (!loading && session) return <Navigate to="/" replace />;
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr(''); setUnverified(false);
    const { error } = await supabase.auth.signInWithPassword({ email: f.email.trim(), password: f.password });
    setBusy(false);
    if (error) { if (/not confirmed/i.test(error.message)) { setUnverified(true); setErr('Your email address is not verified yet.'); } else setErr(error.message); } else nav('/');
  };
  return (
    <Box title="Sign in" footer={<>New here? <Link to="/register/client">Apply to join as a client</Link> · <Link to="/register/trainer">Apply as a trainer</Link><br />Own a gym? <Link to="/register/gym">Register your gym</Link> · <Link to="/pricing">See plans</Link></>}>
      <form onSubmit={submit}>
        <F label="Email" type="email" autoComplete="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        <PasswordInput label="Password" autoComplete="current-password" minLength={1} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
        {err && <div className="err" role="alert">{err} {unverified && <Link to={`/verify?email=${encodeURIComponent(f.email)}`}>Verify now</Link>}</div>}
        <button className="btn p" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <Link to="/forgot">Forgot password?</Link>
    </Box>
  );
}

export function Register({ role }) {
  const [sp] = useSearchParams();
  const [plans, setPlans] = useState([]);
  const [f, setF] = useState({ gym_slug: (sp.get('gym') || '').trim().toLowerCase() });
  const [gymInfo, setGymInfo] = useState(null);   // { name, plans } for a valid code, false for an unknown one, null when empty
  const [errs, setErrs] = useState({}); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [done, setDone] = useState(false);
  // A gym code selects the gym. The lookup reveals only that gym's NAME and active plans. No code = the original gym (existing sign-up links keep working).
  useEffect(() => {
    const code = (f.gym_slug || '').trim().toLowerCase();
    let live = true;
    if (code) { supabase.rpc('public_gym_info', { p_slug: code }).then(({ data }) => { if (!live) return; setGymInfo(data || false); setPlans(data?.plans || []); }); }
    else { setGymInfo(null); if (role === 'client') supabase.from('membership_plans').select('id,name').eq('is_active', true).then(({ data }) => live && setPlans(data || [])); }
    return () => { live = false; };
  }, [role, f.gym_slug]);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setErr('');
    const v = {};
    if ((f.password || '').length < 8) v.password = 'Use at least 8 characters.';
    if (f.password !== f.confirm) v.confirm = 'The passwords do not match.';
    if ((f.gym_slug || '').trim() && gymInfo === false) v.gym_slug = 'That gym code was not found.';
    setErrs(v); if (Object.keys(v).length) return;
    setBusy(true);
    // This metadata only REQUESTS a role. The database always starts the account as pending and an admin grants the role.
    const { error } = await supabase.auth.signUp({
      email: f.email.trim(), password: f.password,
      options: { emailRedirectTo: location.origin + '/app/', data: { gym_slug: (f.gym_slug || '').trim().toLowerCase() || undefined, full_name: f.full_name, phone: f.phone, requested_role: role, age: f.age, fitness_goal: f.fitness_goal, preferred_plan: f.preferred_plan, qualifications: f.qualifications, certifications: f.certifications, experience_years: f.experience_years, specialization: f.specialization } },
    });
    setBusy(false);
    if (error) setErr(error.message); else setDone(true);
  };
  if (done) return (
    <Box title="Application received" footer={<Link to="/login">Go to sign in</Link>}>
      <p className="mut">Your application has been received! No email verification is required. Your gym admin / owner will review and approve your account. Once approved, you can sign in directly.</p>
      <div className="row" style={{ marginTop: 14 }}>
        <Link className="btn p" to="/login">Go to Sign in</Link>
      </div>
    </Box>);
  return (
    <Box title={role === 'client' ? 'Apply to join as a client' : 'Apply to join as a trainer'} footer={<>Already applied? <Link to="/login">Sign in</Link></>}>
      <form onSubmit={submit}>
        <label>Gym code (optional)<input value={f.gym_slug || ''} onChange={set('gym_slug')} placeholder="e.g. iron-house" autoCapitalize="none" spellCheck="false" />
          <small className="mut">{gymInfo ? <>Joining <b>{gymInfo.name}</b></> : errs.gym_slug || (f.gym_slug && gymInfo === false ? 'That gym code was not found.' : 'Your gym gives you a code or a sign-up link. If you are joining ZENTRO FITNESS directly, leave this empty.')}</small></label>
        <F label="Full name" required value={f.full_name || ''} onChange={set('full_name')} autoComplete="name" />
        <div className="fgrid"><F label="Email" type="email" required value={f.email || ''} onChange={set('email')} autoComplete="email" /><F label="Phone (with country code)" type="tel" required placeholder="+91…" value={f.phone || ''} onChange={set('phone')} autoComplete="tel" /></div>
        <PasswordInput label="Password (min 8 characters)" autoComplete="new-password" value={f.password || ''} onChange={set('password')} error={errs.password} />
        <PasswordInput label="Confirm password" autoComplete="new-password" value={f.confirm || ''} onChange={set('confirm')} error={errs.confirm} />
        {role === 'client' ? (<>
          <div className="fgrid"><F label="Age" type="number" min="10" max="100" value={f.age || ''} onChange={set('age')} />
            <label>Preferred plan<select value={f.preferred_plan || ''} onChange={set('preferred_plan')}><option value="">No preference</option>{plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label></div>
          <F label="Fitness goal" placeholder="e.g. build strength, lose weight" value={f.fitness_goal || ''} onChange={set('fitness_goal')} />
        </>) : (<>
          <F label="Qualifications" value={f.qualifications || ''} onChange={set('qualifications')} />
          <F label="Certifications" value={f.certifications || ''} onChange={set('certifications')} />
          <div className="fgrid"><F label="Experience (years)" type="number" min="0" max="60" value={f.experience_years || ''} onChange={set('experience_years')} /><F label="Specialization" value={f.specialization || ''} onChange={set('specialization')} /></div>
        </>)}
        {err && <div className="err" role="alert">{err}</div>}
        <button className="btn p" disabled={busy}>{busy ? 'Sending application…' : 'Apply to join'}</button>
      </form>
    </Box>
  );
}

export function Forgot() {
  const [email, setEmail] = useState(''); const [sent, setSent] = useState(false); const [err, setErr] = useState('');
  const submit = async (e) => { e.preventDefault(); const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: location.origin + '/app/' }); if (error) setErr(error.message); else setSent(true); };
  return (<Box title="Reset password" footer={<Link to="/login">Back to sign in</Link>}>
    {sent ? <p className="mut">If that email has an account, a reset link is on its way.</p> : (<form onSubmit={submit}><F label="Email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />{err && <div className="err">{err}</div>}<button className="btn p">Send reset link</button></form>)}
  </Box>);
}

export function Reset() {
  const nav = useNavigate(); const toast = useToast();
  const [pw, setPw] = useState(''); const [pw2, setPw2] = useState(''); const [errs, setErrs] = useState({});
  const submit = async (e) => {
    e.preventDefault(); const v = {};
    if (pw.length < 8) v.pw = 'Use at least 8 characters.'; if (pw !== pw2) v.pw2 = 'The passwords do not match.';
    setErrs(v); if (Object.keys(v).length) return;
    const { error } = await supabase.auth.updateUser({ password: pw });
    if (error) setErrs({ pw: error.message }); else { toast('Password updated'); nav('/'); }
  };
  return (<Box title="Choose a new password"><form onSubmit={submit}><PasswordInput label="New password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} error={errs.pw} /><PasswordInput label="Confirm new password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} error={errs.pw2} /><button className="btn p">Update password</button></form></Box>);
}

export function Status() {
  const { session, profile, loading, signOut, refresh } = useAuth();
  const nav = useNavigate();
  if (loading) return <Spinner />;
  if (!session) return <Navigate to="/login" replace />;
  if (profile?.approval_status === 'approved') return <Navigate to="/" replace />;
  if (profile && !profile.gym_id) return <Navigate to="/gym-setup" replace />;
  const s = profile?.approval_status || 'pending';
  const copy = {
    pending: ['Waiting for approval', 'Your application has been received and is waiting for an admin to approve it. You will get an email when that happens.'],
    rejected: ['Application not approved', 'Your application was not approved.' + (profile?.rejection_reason ? ' Reason: ' + profile.rejection_reason : '')],
    suspended: ['Account suspended', 'Your account is currently suspended. Please contact the gym front desk.'],
  }[s];
  return (<Box title={copy[0]}><p className="mut">{copy[1]}</p><div className="row"><button className="btn" onClick={refresh}>Check again</button><button className="btn" onClick={async () => { await signOut(); nav('/login'); }}>Sign out</button></div></Box>);
}
