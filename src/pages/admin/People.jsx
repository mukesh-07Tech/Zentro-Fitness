import { useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase, q, niceError } from '../../lib/supabase';
import { Async, Badge, Modal, Page, Panel, Table, useAsync, useToast } from '../../components/ui.jsx';
import { fmtD, upload } from '../../lib/util';

export default function People({ kind }) {
  const toast = useToast();
  const [status, setStatus] = useState(''); const [search, setSearch] = useState(''); const [edit, setEdit] = useState(null); const [assign, setAssign] = useState(null); const [mem, setMem] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const st = useAsync(async () => {
    const [people, roles, asg, memb, plans, perf] = await Promise.all([
      q(supabase.from('profiles').select('*,client_profiles(*),trainer_profiles(*)').eq('requested_role', kind).in('approval_status', ['approved', 'suspended', 'rejected']).order('full_name')),
      q(supabase.from('user_roles').select('user_id,role')), q(supabase.from('trainer_assignments').select('client_id,trainer_id,status').in('status', ['active', 'transferring'])),
      q(supabase.from('client_memberships').select('client_id,ends_on,status,plan:membership_plans(name)').order('ends_on', { ascending: false })), q(supabase.from('membership_plans').select('id,name,duration_days').eq('is_active', true)),
      kind === 'trainer' ? q(supabase.rpc('admin_trainer_performance')) : [],
    ]);
    const hasRole = new Set(roles.filter((r) => r.role === kind).map((r) => r.user_id));
    return { rows: people.filter((p) => hasRole.has(p.id) || p.approval_status === 'rejected'), asg, memb, plans, perf, names: Object.fromEntries(people.map((p) => [p.id, p.full_name])) };
  }, [kind]);
  const setStat = async (p, s) => { try { await q(supabase.rpc('review_account', { p_user: p.id, p_status: s, p_reason: s === 'rejected' ? 'Set by admin' : null })); toast('Updated'); st.reload(); } catch (e) { toast(niceError(e)); } };
  const saveEdit = async (e) => { e.preventDefault(); try { await q(supabase.from('profiles').update({ full_name: edit.full_name, phone: edit.phone || null }).eq('id', edit.id)); toast('Saved'); setEdit(null); st.reload(); } catch (err) { toast(niceError(err)); } };
  return (
    <Page eyebrow="Admin" title={kind === 'client' ? 'Clients' : 'Trainers'} actions={<div className="filter-bar"><button className="btn p" onClick={() => setCreateOpen(true)}>+ Add {kind === 'client' ? 'Client' : 'Trainer'}</button><input placeholder="Search name or phone…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ minWidth: 200 }} aria-label="Search" /><select value={status} onChange={(e) => setStatus(e.target.value)} style={{ minWidth: 140 }} aria-label="Status"><option value="">All statuses</option><option value="approved">Active</option><option value="suspended">Suspended</option><option value="rejected">Rejected</option></select></div>}>
      <Panel><Async state={st}>{(d) => (
        <Table rows={d.rows.filter((p) => (!status || p.approval_status === status) && (!search || p.full_name.toLowerCase().includes(search.toLowerCase())))}
          cols={kind === 'client' ? [
            { label: 'Name', render: (p) => <Link to={`/admin/clients/${p.id}`}>{p.full_name}</Link> }, { label: 'Email', key: 'email' }, { label: 'Phone', key: 'phone' },
            { label: 'Plan', render: (p) => { const m = d.memb.find((x) => x.client_id === p.id); return m ? `${m.plan?.name} (to ${fmtD(m.ends_on)})` : '—'; } },
            { label: 'Trainer', render: (p) => { const a = d.asg.find((x) => x.client_id === p.id); return a ? d.names[a.trainer_id] || 'Assigned' : '—'; } },
            { label: 'Status', render: (p) => <Badge tone={p.approval_status === 'approved' ? 'ok' : 'bad'}>{p.approval_status}</Badge> },
            { label: '', render: (p) => <div className="row"><button className="btn sm" onClick={() => setEdit(p)}>Edit</button><button className="btn sm" onClick={() => setAssign(p)}>Assign trainer</button><button className="btn sm" onClick={() => setMem(p)}>Membership</button>
              {p.approval_status === 'approved' ? <button className="btn danger sm" onClick={() => setStat(p, 'suspended')}>Suspend</button> : <button className="btn p sm" onClick={() => setStat(p, 'approved')}>Reactivate</button>}</div> }]
            : [
              { label: 'Name', key: 'full_name' }, { label: 'Email', key: 'email' }, { label: 'Specialization', render: (p) => p.trainer_profiles?.specialization || '—' }, { label: 'Experience', render: (p) => `${p.trainer_profiles?.experience_years ?? '—'} yrs` },
              { label: 'Clients', render: (p) => d.asg.filter((a) => a.trainer_id === p.id).length }, { label: 'Sessions done (30d)', render: (p) => d.perf.find((x) => x.trainer_id === p.id)?.sessions_completed ?? 0 },
              { label: 'Status', render: (p) => <Badge tone={p.approval_status === 'approved' ? 'ok' : 'bad'}>{p.approval_status}</Badge> },
              { label: '', render: (p) => <div className="row"><button className="btn sm" onClick={() => setEdit(p)}>Edit</button>{p.approval_status === 'approved' ? <button className="btn danger sm" onClick={() => setStat(p, 'suspended')}>Suspend</button> : <button className="btn p sm" onClick={() => setStat(p, 'approved')}>Reactivate</button>}</div> }]} />)}</Async></Panel>
      <Modal open={!!edit} onClose={() => setEdit(null)} title="Edit details">{edit && <form onSubmit={saveEdit}><label>Full name<input required value={edit.full_name} onChange={(e) => setEdit({ ...edit, full_name: e.target.value })} /></label><label>Phone<input value={edit.phone || ''} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></label><button className="btn p">Save</button></form>}</Modal>
      {createOpen && <CreateMemberModal kind={kind} onClose={() => setCreateOpen(false)} onDone={st.reload} />}
      {assign && <AssignModal client={assign} onClose={() => setAssign(null)} onDone={st.reload} />}
      {mem && <MembershipModal client={mem} plans={st.data?.plans || []} onClose={() => setMem(null)} onDone={st.reload} />}
    </Page>
  );
}

function CreateMemberModal({ kind, onClose, onDone }) {
  const toast = useToast();
  const [f, setF] = useState({ full_name: '', email: '', phone: '', password: 'Password123!' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      await q(supabase.rpc('admin_create_member_user', {
        p_email: f.email.trim(),
        p_full_name: f.full_name.trim(),
        p_role: kind,
        p_phone: f.phone.trim() || null,
        p_password: f.password || 'Password123!',
      }));
      toast(`${kind === 'client' ? 'Client' : 'Trainer'} created with password ${f.password || 'Password123!'}`);
      onDone();
      onClose();
    } catch (e) {
      setErr(niceError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={`Add new ${kind === 'client' ? 'Client' : 'Trainer'}`}>
      <form onSubmit={submit}>
        <label>
          Full name
          <input required placeholder="e.g. John Doe" value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} />
        </label>
        <label>
          Email address
          <input type="email" required placeholder="e.g. john@example.com" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        </label>
        <label>
          Phone (optional)
          <input type="tel" placeholder="+91…" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        </label>
        <label>
          Password
          <input required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
          <small className="mut">Default: Password123! · Auto-approved, no email verification needed</small>
        </label>
        {err && <div className="err" role="alert" style={{ marginBottom: 12 }}>{err}</div>}
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 14 }}>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn p" disabled={busy}>{busy ? 'Creating…' : `Create ${kind === 'client' ? 'Client' : 'Trainer'}`}</button>
        </div>
      </form>
    </Modal>
  );
}

function AssignModal({ client, onClose, onDone }) {
  const toast = useToast(); const [t, setT] = useState(''); const [why, setWhy] = useState('');
  const trainers = useAsync(() => q(supabase.from('trainer_directory').select('id,full_name')), []);
  const go = async (e) => { e.preventDefault(); try { await q(supabase.rpc('admin_assign_trainer', { p_client: client.id, p_trainer: t, p_reason: why })); toast('Trainer assigned (audited)'); onDone(); onClose(); } catch (err) { toast(niceError(err)); } };
  return (<Modal open onClose={onClose} title={`Assign trainer to ${client.full_name}`}><p className="legend">An admin assignment ends any current assignment immediately and is recorded in the audit log. For a normal change use the client's transfer request so the handover rule applies.</p>
    <form onSubmit={go}><Async state={trainers}>{(rows) => <label>Trainer<select required value={t} onChange={(e) => setT(e.target.value)}><option value="">Choose…</option>{rows.map((x) => <option key={x.id} value={x.id}>{x.full_name}</option>)}</select></label>}</Async>
      <label>Reason<input required value={why} onChange={(e) => setWhy(e.target.value)} /></label><button className="btn p">Assign</button></form></Modal>);
}
function MembershipModal({ client, plans, onClose, onDone }) {
  const toast = useToast(); const [f, setF] = useState({ plan_id: '', starts_on: new Date().toISOString().slice(0, 10) });
  const go = async (e) => {
    e.preventDefault(); const plan = plans.find((p) => p.id === f.plan_id); const end = new Date(f.starts_on); end.setDate(end.getDate() + plan.duration_days - 1);
    try { await q(supabase.from('client_memberships').insert({ client_id: client.id, plan_id: f.plan_id, starts_on: f.starts_on, ends_on: end.toISOString().slice(0, 10) })); toast('Membership added'); onDone(); onClose(); } catch (err) { toast(niceError(err)); }
  };
  return (<Modal open onClose={onClose} title={`Membership for ${client.full_name}`}><form onSubmit={go}><label>Plan<select required value={f.plan_id} onChange={(e) => setF({ ...f, plan_id: e.target.value })}><option value="">Choose…</option>{plans.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.duration_days} days)</option>)}</select></label>
    <label>Starts on<input type="date" required value={f.starts_on} onChange={(e) => setF({ ...f, starts_on: e.target.value })} /></label><p className="legend">The end date is calculated from the plan duration. Record the payment under Payments.</p><button className="btn p">Add membership</button></form></Modal>);
}
