import { useState } from 'react';
import { supabase, q, niceError } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useTenant } from '../../contexts/TenantContext.jsx';
import { Async, Page, Panel, PasswordInput, useAsync, useToast } from '../../components/ui.jsx';
import { signedMap, upload } from '../../lib/util';

const REMINDERS = [['reminder_water', 'Water'], ['reminder_breakfast', 'Breakfast'], ['reminder_lunch', 'Lunch'], ['reminder_dinner', 'Dinner'], ['reminder_snack', 'Snacks'], ['reminder_gym', 'Gym session'], ['reminder_sleep', 'Sleep']];

// Step 1: prove you know the current password. Step 2: choose a new one and confirm it.
function PasswordPanel() {
  const { user } = useAuth(); const toast = useToast();
  const [step, setStep] = useState(1); const [cur, setCur] = useState(''); const [pw, setPw] = useState(''); const [pw2, setPw2] = useState('');
  const [errs, setErrs] = useState({}); const [busy, setBusy] = useState(false);
  const verify = async (e) => {
    e.preventDefault(); setBusy(true); setErrs({});
    const { error } = await supabase.auth.signInWithPassword({ email: user.email, password: cur });
    setBusy(false);
    if (error) setErrs({ cur: 'That is not your current password.' }); else setStep(2);
  };
  const change = async (e) => {
    e.preventDefault(); const v = {};
    if (pw.length < 8) v.pw = 'Use at least 8 characters.'; else if (pw === cur) v.pw = 'The new password must be different from the current one.';
    if (pw !== pw2) v.pw2 = 'The passwords do not match.';
    setErrs(v); if (Object.keys(v).length) return;
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) return setErrs({ pw: error.message });
    toast('Password changed'); setStep(1); setCur(''); setPw(''); setPw2('');
  };
  return (
    <Panel title="Change password">
      {step === 1 ? (
        <form onSubmit={verify}><PasswordInput label="Current password" autoComplete="current-password" minLength={1} value={cur} onChange={(e) => setCur(e.target.value)} error={errs.cur} /><button className="btn" disabled={busy || !cur}>{busy ? 'Checking…' : 'Verify current password'}</button></form>
      ) : (
        <form onSubmit={change}><p className="legend">Current password verified. Choose a new one.</p>
          <PasswordInput label="New password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} error={errs.pw} />
          <PasswordInput label="Confirm new password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} error={errs.pw2} />
          <div className="row"><button className="btn p" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button><button type="button" className="btn" onClick={() => { setStep(1); setCur(''); }}>Cancel</button></div></form>)}
    </Panel>
  );
}

export default function Settings() {
  const { user, profile, role, refresh } = useAuth(); const toast = useToast();
  const tenant = useTenant();
  const gym = tenant?.gym;
  const [gymName, setGymName] = useState('');
  const [gymLogo, setGymLogo] = useState('');
  const [savingGym, setSavingGym] = useState(false);

  const st = useAsync(async () => {
    const [pref, med, cp, tp, gymData] = await Promise.all([
      q(supabase.from('notification_preferences').select('*').eq('user_id', user.id).maybeSingle()),
      role === 'client' ? q(supabase.from('client_medical').select('*').eq('client_id', user.id).maybeSingle()) : null,
      role === 'client' ? q(supabase.from('client_profiles').select('*').eq('id', user.id).maybeSingle()) : null,
      role === 'trainer' ? q(supabase.from('trainer_profiles').select('*').eq('id', user.id).maybeSingle()) : null,
      gym?.id ? q(supabase.from('gyms').select('name,logo_url').eq('id', gym.id).maybeSingle()) : null,
    ]);
    if (gymData) {
      setGymName(gymData.name || '');
      setGymLogo(gymData.logo_url || '');
    }
    const { data: files } = await supabase.storage.from('avatars').list(user.id, { limit: 1, sortBy: { column: 'created_at', order: 'desc' } });
    const m = files?.[0] ? await signedMap('avatars', [`${user.id}/${files[0].name}`]) : {};
    return { pref: pref || { user_id: user.id, email: true, whatsapp: false, reminders: {} }, med: med || { client_id: user.id, injury_info: '', consent_trainer_access: false }, cp, tp, avatar: Object.values(m)[0] || null };
  }, [user.id, role, gym?.id]);
  const [prof, setProf] = useState(null); const [pw, setPw] = useState('');
  const run = async (fn, ok = 'Saved') => { try { await fn(); toast(ok); } catch (e) { toast(niceError(e)); } };

  const saveGymBranding = async () => {
    if (!gymName.trim()) { toast('Gym name cannot be empty'); return; }
    setSavingGym(true);
    try {
      await q(supabase.rpc('admin_update_gym_branding', {
        p_name: gymName.trim(),
        p_logo_url: gymLogo.trim() || null,
        p_clear_logo: !gymLogo.trim()
      }));
      toast('Gym name and logo updated!');
      if (tenant?.refresh) tenant.refresh();
      st.reload();
    } catch (e) {
      toast(niceError(e));
    } finally {
      setSavingGym(false);
    }
  };

  const removeGymLogo = async () => {
    setSavingGym(true);
    try {
      await q(supabase.rpc('admin_update_gym_branding', {
        p_name: gymName.trim() || gym.name,
        p_logo_url: null,
        p_clear_logo: true
      }));
      setGymLogo('');
      toast('Gym logo removed!');
      if (tenant?.refresh) tenant.refresh();
      st.reload();
    } catch (e) {
      toast(niceError(e));
    } finally {
      setSavingGym(false);
    }
  };

  const uploadGymLogo = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 5242880) { toast('Logo image must be under 5 MB'); return; }
    try {
      const ext = file.name.split('.').pop();
      const path = `${gym.id}/logo_${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage.from('gym-logos').upload(path, file, { upsert: true });
      if (upErr) throw upErr;
      const { data: pubData } = supabase.storage.from('gym-logos').getPublicUrl(path);
      const url = pubData.publicUrl;
      setGymLogo(url);
      await q(supabase.rpc('admin_update_gym_branding', { p_name: gymName.trim() || gym.name, p_logo_url: url }));
      toast('Gym logo uploaded and saved!');
      if (tenant?.refresh) tenant.refresh();
      st.reload();
    } catch (err) {
      toast(niceError(err));
    }
  };

  return (
    <Page eyebrow="Account" title="Settings">
      <Async state={st}>{(d) => { const p = prof || { full_name: profile.full_name, phone: profile.phone || '', timezone: profile.timezone, ...(d.cp || {}), ...(d.tp || {}) }; const set = (k) => (e) => setProf({ ...p, [k]: e.target.value }); const pref = d.pref;
        const savePref = (next) => run(async () => { await q(supabase.from('notification_preferences').upsert({ user_id: user.id, email: next.email, whatsapp: next.whatsapp, reminders: next.reminders })); st.reload(); });
        return (
          <div className="g2">
            <Panel title="Profile">
              {d.avatar && <img src={d.avatar} alt="Your profile" style={{ width: 84, height: 84, objectFit: 'cover', borderRadius: '50%' }} />}
              <label>Profile picture (JPG/PNG/WebP, max 2 MB)<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => { const f = e.target.files[0]; if (f) run(async () => { if (f.size > 2097152) throw new Error('Image must be under 2 MB'); await upload('avatars', f, user.id); window.dispatchEvent(new Event('forge-avatar')); st.reload(); }, 'Picture updated'); }} /></label>
              <label>Full name<input value={p.full_name} onChange={set('full_name')} /></label>
              <label>Phone (with country code, used for WhatsApp)<input value={p.phone || ''} onChange={set('phone')} /></label>
              <label>Timezone<input value={p.timezone} onChange={set('timezone')} /></label>
              {role === 'client' && <><label>Fitness goal<input value={p.fitness_goal || ''} onChange={set('fitness_goal')} /></label><label>Experience level<select value={p.experience_level || ''} onChange={set('experience_level')}><option value="">Not set</option><option>Beginner</option><option>Intermediate</option><option>Advanced</option></select></label></>}
              {role === 'trainer' && <><label>Specialization<input value={p.specialization || ''} onChange={set('specialization')} /></label><label>Certifications<input value={p.certifications || ''} onChange={set('certifications')} /></label><label>Bio<textarea rows="3" value={p.bio || ''} onChange={set('bio')} /></label></>}
              <button className="btn p" onClick={() => run(async () => {
                await q(supabase.from('profiles').update({ full_name: p.full_name, phone: p.phone || null, timezone: p.timezone }).eq('id', user.id));
                if (role === 'client') await q(supabase.from('client_profiles').update({ fitness_goal: p.fitness_goal || null, experience_level: p.experience_level || null }).eq('id', user.id));
                if (role === 'trainer') await q(supabase.from('trainer_profiles').update({ specialization: p.specialization || null, certifications: p.certifications || null, bio: p.bio || null }).eq('id', user.id));
                await refresh();
              })}>Save profile</button>
            </Panel>
            <div className="pg">
              <Panel title="Notifications">
                <label className="ck"><input type="checkbox" checked={pref.email} onChange={(e) => savePref({ ...pref, email: e.target.checked })} />Email notifications</label>
                <label className="ck"><input type="checkbox" checked={pref.whatsapp} onChange={(e) => savePref({ ...pref, whatsapp: e.target.checked })} />WhatsApp notifications (needs a phone number)</label>
                {role === 'client' && (<><b>Reminders</b>{REMINDERS.map(([k, l]) => (
                  <label className="ck" key={k}><input type="checkbox" checked={pref.reminders?.[k] !== false} onChange={(e) => savePref({ ...pref, reminders: { ...pref.reminders, [k]: e.target.checked } })} />{l} reminders</label>))}
                  <p className="legend">Your trainer sets the reminder times. Here you choose which kinds you want to receive.</p></>)}
              </Panel>
              {role === 'client' && (
                <Panel title="Health information">
                  <label>Injuries or medical notes (optional)<textarea rows="3" value={prof?.injury ?? d.med.injury_info ?? ''} onChange={(e) => setProf({ ...p, injury: e.target.value })} /></label>
                  <label className="ck"><input type="checkbox" checked={prof?.consent ?? d.med.consent_trainer_access} onChange={(e) => setProf({ ...p, consent: e.target.checked })} />I allow my assigned trainer to see this information</label>
                  <button className="btn" onClick={() => run(async () => { await q(supabase.from('client_medical').upsert({ client_id: user.id, injury_info: p.injury ?? d.med.injury_info ?? '', consent_trainer_access: p.consent ?? d.med.consent_trainer_access })); st.reload(); })}>Save health information</button>
                </Panel>)}
              {role === 'admin' && gym && (
                <Panel title="Gym Branding (Name & Logo)">
                  <p className="mut" style={{ fontSize: '.88rem', marginBottom: 12 }}>
                    Update your gym's display name and custom logo. Changes reflect immediately across all client, trainer, and admin dashboards and are visible to the platform owner.
                  </p>
                  {gymLogo ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 14 }}>
                      <img src={gymLogo} alt={gymName} style={{ height: 60, maxWidth: 160, objectFit: 'contain', background: 'var(--bg2)', padding: 6, borderRadius: 6, border: '1px solid var(--line)' }} />
                      <button type="button" className="btn sm danger" disabled={savingGym} onClick={removeGymLogo}>Remove logo</button>
                    </div>
                  ) : null}
                  <label>Gym Name<input value={gymName} onChange={(e) => setGymName(e.target.value)} placeholder="e.g. Iron Pulse Fitness" /></label>
                  <label>Upload New Logo (PNG / JPG / WebP / SVG, max 5MB)<input type="file" accept="image/jpeg,image/png,image/webp,image/svg+xml" onChange={uploadGymLogo} /></label>
                  <label>Or Logo Direct URL (optional)<input value={gymLogo} onChange={(e) => setGymLogo(e.target.value)} placeholder="https://example.com/logo.png" /></label>
                  <button className="btn p" disabled={savingGym} onClick={saveGymBranding}>
                    {savingGym ? 'Saving…' : 'Save Gym Branding'}
                  </button>
                </Panel>
              )}
              <PasswordPanel />
            </div>
          </div>); }}</Async>
    </Page>
  );
}
