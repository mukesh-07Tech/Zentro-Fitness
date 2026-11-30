import { useState } from 'react';
import { supabase, q } from '../../lib/supabase';
import { AdminSuccessModal, Badge, Modal, Page, Panel, Table, Tabs, useAsync } from '../../components/ui.jsx';
import { fmtDT } from '../../lib/util';
import { Area, Confirm, GymLink, Pager, safeTerm, useCanWrite, usePaged, useRpc } from './hq.jsx';

export default function HqUsers() {
  const [role, setRole] = useState('admin'); const [gym, setGym] = useState(''); const [search, setSearch] = useState(''); const [view, setView] = useState(null); const [act, setAct] = useState(null);
  const [addOpen, setAddOpen] = useState(false);
  const [f, setF] = useState({ full_name: '', email: '', phone: '', gym_id: '', password: 'Password123!' });
  const [createBusy, setCreateBusy] = useState(false);
  const [createErr, setCreateErr] = useState('');
  const [successAdmin, setSuccessAdmin] = useState(null);
  const canWrite = useCanWrite('users'); const [call, busy] = useRpc();
  const gyms = useAsync(() => q(supabase.from('gyms').select('id,name').order('name')), []);
  const p = usePaged((from, to) => {
    let b = supabase.from('user_roles').select('user_id, role, gym_id, granted_at, profiles!inner(id, full_name, email, phone, approval_status, created_at), gyms(name)', { count: 'exact' }).eq('role', role).order('granted_at', { ascending: false }).range(from, to);
    if (gym) b = b.eq('gym_id', gym);
    if (search.trim()) b = b.or(`full_name.ilike.%${safeTerm(search)}%,email.ilike.%${safeTerm(search)}%`, { foreignTable: 'profiles' });
    return b;
  }, [role, gym, search]);
  const logins = useAsync(() => (view ? q(supabase.from('login_events').select('created_at,user_agent').eq('user_id', view.user_id).order('created_at', { ascending: false }).limit(10)).catch(() => null) : null), [view?.user_id]);
  const tone = { approved: 'ok', pending: 'warn', rejected: 'bad', suspended: 'bad' };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!f.gym_id) { setCreateErr('Please select a gym'); return; }
    setCreateBusy(true);
    setCreateErr('');
    try {
      if (role === 'admin') {
        const res = await q(supabase.rpc('admin_create_staff_admin', {
          p_email: f.email.trim(),
          p_full_name: f.full_name.trim(),
          p_phone: f.phone.trim() || null,
          p_gym_id: f.gym_id,
        }));
        setAddOpen(false);
        setSuccessAdmin(res);
        p.reload();
      } else {
        await q(supabase.rpc('admin_create_member_user', {
          p_email: f.email.trim(),
          p_full_name: f.full_name.trim(),
          p_role: role,
          p_phone: f.phone.trim() || null,
          p_password: f.password || 'Password123!',
          p_gym_id: f.gym_id,
        }));
        setAddOpen(false);
        p.reload();
      }
    } catch (err) {
      setCreateErr(err.message || 'Failed to create user');
    } finally {
      setCreateBusy(false);
    }
  };

  return (
    <Area area="users"><Page eyebrow="ZENTRO HQ" title="Users across all gyms" actions={canWrite && <button className="btn p" onClick={() => { setF({ full_name: '', email: '', phone: '', gym_id: gym || '', password: 'Password123!' }); setAddOpen(true); setCreateErr(''); }}>+ Add user</button>}>
      <Tabs tabs={[['admin', 'Gym admins'], ['trainer', 'Trainers'], ['client', 'Clients']]} value={role} onChange={setRole} />
      <Panel>
        <div className="row" style={{ marginBottom: 12, flexWrap: 'wrap' }}>
          <input placeholder="Search name or email" value={search} onChange={(e) => setSearch(e.target.value)} style={{ minWidth: 240 }} />
          <select value={gym} onChange={(e) => setGym(e.target.value)} aria-label="Gym"><option value="">All gyms</option>{(gyms.data || []).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
        </div>
        {p.error ? <div className="box">{p.error}</div> : <Table rowKey="user_id" rows={p.rows} empty={p.loading ? 'Loading…' : 'No users match.'} cols={[
          { label: 'Name', render: (r) => r.profiles.full_name }, { label: 'Email', render: (r) => r.profiles.email || '—' }, { label: 'Gym', render: (r) => <GymLink id={r.gym_id} name={r.gyms?.name} /> },
          { label: 'Account', render: (r) => <Badge tone={tone[r.profiles.approval_status]}>{r.profiles.approval_status}</Badge> }, { label: 'Joined', render: (r) => fmtDT(r.profiles.created_at) },
          {
            label: '', render: (r) => <span className="row"><button className="btn sm" onClick={() => setView(r)}>Details</button>
              {canWrite && (r.profiles.approval_status === 'approved' ? <button className="btn sm danger" onClick={() => setAct({ r, to: 'suspended' })}>Deactivate</button> : r.profiles.approval_status === 'suspended' ? <button className="btn sm" onClick={() => setAct({ r, to: 'approved' })}>Activate</button> : null)}</span>
          }]} />}
        <Pager p={p} />
      </Panel>
      <Modal open={!!view} onClose={() => setView(null)} title={view?.profiles.full_name || ''}>
        {view && (<>
          <div className="fgrid">{[['Role', view.role], ['Gym', view.gyms?.name], ['Email', view.profiles.email], ['Phone', view.profiles.phone], ['Account status', view.profiles.approval_status], ['Registered', fmtDT(view.profiles.created_at)]].map(([k, v]) => <div key={k}><small className="mut">{k}</small><div>{v || '—'}</div></div>)}</div>
          <h4 style={{ margin: '16px 0 6px' }}>Recent sign-ins</h4>
          {logins.data === null && !logins.loading ? <p className="mut"><small>Your platform role cannot view sign-in history.</small></p> : <Table rowKey="created_at" rows={logins.data || []} empty="No sign-ins recorded yet." cols={[{ label: 'When', render: (r) => fmtDT(r.created_at) }, { label: 'Device', render: (r) => (r.user_agent || '—').slice(0, 60) }]} />}
        </>)}
      </Modal>
      <Modal open={addOpen} onClose={() => setAddOpen(false)} title={`Add ${role === 'admin' ? 'Gym Admin' : role === 'trainer' ? 'Trainer' : 'Client'}`}>
        <form onSubmit={handleCreate}>
          <label>Gym *
            <select required value={f.gym_id} onChange={(e) => setF({ ...f, gym_id: e.target.value })}>
              <option value="">Choose gym…</option>
              {(gyms.data || []).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </label>
          <label>Full name *
            <input required placeholder="e.g. Jane Doe" value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} />
          </label>
          <label>Email address *
            <input type="email" required placeholder="e.g. jane@example.com" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
          </label>
          <label>Phone (optional)
            <input type="tel" placeholder="+91…" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
          </label>
          <label>Password
            <input required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
            <small className="mut">Default: Password123! · Auto-approved immediately</small>
          </label>
          {createErr && <div className="err" role="alert" style={{ marginBottom: 12 }}>{createErr}</div>}
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 14 }}>
            <button type="button" className="btn" onClick={() => setAddOpen(false)} disabled={createBusy}>Cancel</button>
            <button type="submit" className="btn p" disabled={createBusy}>{createBusy ? 'Creating…' : 'Create User'}</button>
          </div>
        </form>
      </Modal>
      <Confirm open={!!act} onClose={() => setAct(null)} title={act?.to === 'suspended' ? 'Deactivate this account?' : 'Activate this account?'} danger={act?.to === 'suspended'} reason="optional" busy={busy}
        confirmLabel={act?.to === 'suspended' ? 'Deactivate' : 'Activate'}
        onConfirm={(reason) => call('hq_set_account_status', { p_user: act.r.user_id, p_status: act.to, p_reason: reason || null }, 'Account updated', () => { setAct(null); p.reload(); })}>
        <p className="mut">{act?.r.profiles.full_name} ({act?.r.role}) {act?.to === 'suspended' ? 'will lose access immediately. Their data is kept.' : 'will regain access.'}</p></Confirm>
      {successAdmin && <AdminSuccessModal data={successAdmin} onClose={() => setSuccessAdmin(null)} />}
    </Page></Area>
  );
}
