import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Pencil } from 'lucide-react';
import { supabase, q, niceError } from '../../lib/supabase';
import { ActionMenu, AdminSuccessModal, Async, Badge, Modal, Page, Panel, Table, useAsync, useToast } from '../../components/ui.jsx';
import { fmtD, fmtDT } from '../../lib/util';

export default function People({ kind }) {
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const [status, setStatus] = useState(sp.get('status') || '');
  const [search, setSearch] = useState(sp.get('search') || '');
  const [edit, setEdit] = useState(null);
  const [assign, setAssign] = useState(null);
  const [mem, setMem] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [successAdmin, setSuccessAdmin] = useState(null);

  const title = kind === 'client' ? 'Clients' : kind === 'trainer' ? 'Trainers' : 'Staff & Admins';

  const st = useAsync(async () => {
    const [people, roles, asg, memb, plans, perf] = await Promise.all([
      q(supabase.from('profiles').select('*,client_profiles(*),trainer_profiles(*)').eq('requested_role', kind).in('approval_status', ['approved', 'suspended', 'rejected', 'pending']).order('full_name')),
      q(supabase.from('user_roles').select('user_id,role')),
      kind === 'admin' ? [] : q(supabase.from('trainer_assignments').select('client_id,trainer_id,status').in('status', ['active', 'transferring'])),
      kind === 'client' ? q(supabase.from('client_memberships').select('client_id,ends_on,status,plan:membership_plans(name)').order('ends_on', { ascending: false })) : [],
      kind === 'client' ? q(supabase.from('membership_plans').select('id,name,duration_days').eq('is_active', true)) : [],
      kind === 'trainer' ? q(supabase.rpc('admin_trainer_performance')) : [],
    ]);
    const hasRole = new Set(roles.filter((r) => r.role === kind).map((r) => r.user_id));
    return {
      rows: people.filter((p) => hasRole.has(p.id) || p.approval_status === 'rejected' || p.approval_status === 'pending'),
      asg, memb, plans, perf,
      names: Object.fromEntries(people.map((p) => [p.id, p.full_name]))
    };
  }, [kind]);

  const setStat = async (p, s) => {
    try {
      await q(supabase.rpc('review_account', { p_user: p.id, p_status: s, p_reason: s === 'rejected' ? 'Set by admin' : null }));
      toast(`Account ${s}`);
      st.reload();
    } catch (e) {
      toast(niceError(e));
    }
  };

  const saveEdit = async (e) => {
    e.preventDefault();
    try {
      await q(supabase.from('profiles').update({ full_name: edit.full_name, phone: edit.phone || null }).eq('id', edit.id));
      toast('Saved');
      setEdit(null);
      st.reload();
    } catch (err) {
      toast(niceError(err));
    }
  };

  const resetFilters = () => {
    setStatus('');
    setSearch('');
    setSp({});
  };

  const hasFilters = Boolean(status || search);

  return (
    <Page
      eyebrow="Admin"
      title={title}
      actions={
        <div className="filter-bar">
          <button className="btn p" onClick={() => setCreateOpen(true)}>
            + Add {kind === 'client' ? 'Client' : kind === 'trainer' ? 'Trainer' : 'Admin'}
          </button>
          <input
            placeholder="Search name, email or phone…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setSp(e.target.value ? { search: e.target.value, ...(status ? { status } : {}) } : (status ? { status } : {}));
            }}
            style={{ minWidth: 200 }}
            aria-label="Search"
          />
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setSp(e.target.value ? { status: e.target.value, ...(search ? { search } : {}) } : (search ? { search } : {}));
            }}
            style={{ minWidth: 140 }}
            aria-label="Status"
          >
            <option value="">All statuses</option>
            <option value="approved">Active</option>
            <option value="pending">Pending</option>
            <option value="suspended">Suspended</option>
            <option value="rejected">Rejected</option>
          </select>
          {hasFilters && (
            <button className="btn sm" onClick={resetFilters} title="Reset filters">
              Reset
            </button>
          )}
        </div>
      }
    >
      <Panel>
        <Async state={st}>
          {(d) => {
            const filtered = d.rows.filter((p) => {
              if (status && p.approval_status !== status) return false;
              if (search) {
                const s = search.toLowerCase();
                const matchName = (p.full_name || '').toLowerCase().includes(s);
                const matchEmail = (p.email || '').toLowerCase().includes(s);
                const matchPhone = (p.phone || '').toLowerCase().includes(s);
                if (!matchName && !matchEmail && !matchPhone) return false;
              }
              return true;
            });

            const getCols = () => {
              if (kind === 'client') {
                return [
                  { label: 'Name', render: (p) => <Link to={`/admin/clients/${p.id}`} style={{ fontWeight: 600 }}>{p.full_name}</Link> },
                  { label: 'Email', key: 'email' },
                  { label: 'Phone', render: (p) => p.phone || '—' },
                  {
                    label: 'Membership',
                    render: (p) => {
                      const m = d.memb.find((x) => x.client_id === p.id);
                      return m ? `${m.plan?.name || 'Active'} (to ${fmtD(m.ends_on)})` : 'None';
                    }
                  },
                  {
                    label: 'Trainer',
                    render: (p) => {
                      const a = d.asg.find((x) => x.client_id === p.id);
                      return a ? d.names[a.trainer_id] || 'Assigned' : '—';
                    }
                  },
                  {
                    label: 'Status',
                    render: (p) => (
                      <Badge tone={p.approval_status === 'approved' ? 'ok' : p.approval_status === 'pending' ? 'warn' : 'bad'}>
                        {p.approval_status}
                      </Badge>
                    )
                  },
                  {
                    label: 'Actions',
                    render: (p) => (
                      <div className="table-actions-cell">
                        <button
                          type="button"
                          className="edit-icon-btn"
                          title={`Edit ${p.full_name}`}
                          aria-label="Edit"
                          onClick={() => setEdit(p)}
                        >
                          <Pencil size={13} />
                          <span>Edit</span>
                        </button>
                        <ActionMenu
                          items={[
                            { label: 'Assign Trainer', onClick: () => setAssign(p) },
                            { label: 'Manage Membership', onClick: () => setMem(p) },
                            p.approval_status === 'approved'
                              ? { label: 'Suspend Member', danger: true, onClick: () => setStat(p, 'suspended') }
                              : { label: 'Reactivate Member', onClick: () => setStat(p, 'approved') }
                          ]}
                        />
                      </div>
                    )
                  }
                ];
              }

              if (kind === 'trainer') {
                return [
                  { label: 'Name', render: (p) => <span style={{ fontWeight: 600 }}>{p.full_name}</span> },
                  { label: 'Email', key: 'email' },
                  { label: 'Specialization', render: (p) => p.trainer_profiles?.specialization || '—' },
                  { label: 'Experience', render: (p) => `${p.trainer_profiles?.experience_years ?? '—'} yrs` },
                  { label: 'Clients', render: (p) => d.asg.filter((a) => a.trainer_id === p.id).length },
                  { label: 'Sessions (30d)', render: (p) => d.perf.find((x) => x.trainer_id === p.id)?.sessions_completed ?? 0 },
                  {
                    label: 'Status',
                    render: (p) => (
                      <Badge tone={p.approval_status === 'approved' ? 'ok' : p.approval_status === 'pending' ? 'warn' : 'bad'}>
                        {p.approval_status}
                      </Badge>
                    )
                  },
                  {
                    label: 'Actions',
                    render: (p) => (
                      <div className="table-actions-cell">
                        <button
                          type="button"
                          className="edit-icon-btn"
                          title={`Edit ${p.full_name}`}
                          aria-label="Edit"
                          onClick={() => setEdit(p)}
                        >
                          <Pencil size={13} />
                          <span>Edit</span>
                        </button>
                        <ActionMenu
                          items={[
                            p.approval_status === 'approved'
                              ? { label: 'Suspend Trainer', danger: true, onClick: () => setStat(p, 'suspended') }
                              : { label: 'Reactivate Trainer', onClick: () => setStat(p, 'approved') }
                          ]}
                        />
                      </div>
                    )
                  }
                ];
              }

              // Admin view
              return [
                { label: 'Name', render: (p) => <span style={{ fontWeight: 600 }}>{p.full_name}</span> },
                { label: 'Email', key: 'email' },
                { label: 'Phone', render: (p) => p.phone || '—' },
                {
                  label: 'Account Status',
                  render: (p) => (
                    <Badge tone={p.approval_status === 'approved' ? 'ok' : p.approval_status === 'pending' ? 'warn' : 'bad'}>
                      {p.approval_status}
                    </Badge>
                  )
                },
                { label: 'Joined', render: (p) => fmtDT(p.created_at) },
                {
                  label: 'Actions',
                  render: (p) => (
                    <div className="table-actions-cell">
                      <button
                        type="button"
                        className="edit-icon-btn"
                        title={`Edit ${p.full_name}`}
                        aria-label="Edit"
                        onClick={() => setEdit(p)}
                      >
                        <Pencil size={13} />
                        <span>Edit</span>
                      </button>
                      <ActionMenu
                        items={[
                          p.approval_status === 'approved'
                            ? { label: 'Suspend Admin', danger: true, onClick: () => setStat(p, 'suspended') }
                            : { label: 'Reactivate Admin', onClick: () => setStat(p, 'approved') }
                        ]}
                      />
                    </div>
                  )
                }
              ];
            };

            return <Table rows={filtered} empty={hasFilters ? 'No accounts match the current filters.' : `No ${kind}s found.`} cols={getCols()} />;
          }}
        </Async>
      </Panel>

      <Modal open={!!edit} onClose={() => setEdit(null)} title="Edit details">
        {edit && (
          <form onSubmit={saveEdit}>
            <label>Full name<input required value={edit.full_name} onChange={(e) => setEdit({ ...edit, full_name: e.target.value })} /></label>
            <label>Phone<input value={edit.phone || ''} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></label>
            <div className="row" style={{ justifyContent: 'flex-end', marginTop: 14 }}>
              <button type="button" className="btn" onClick={() => setEdit(null)}>Cancel</button>
              <button type="submit" className="btn p">Save Changes</button>
            </div>
          </form>
        )}
      </Modal>

      {createOpen && (
        <CreateMemberModal
          kind={kind}
          onClose={() => setCreateOpen(false)}
          onDone={st.reload}
          onAdminSuccess={(info) => {
            setCreateOpen(false);
            setSuccessAdmin(info);
            st.reload();
          }}
        />
      )}

      {successAdmin && (
        <AdminSuccessModal
          data={successAdmin}
          onClose={() => setSuccessAdmin(null)}
        />
      )}

      {assign && <AssignModal client={assign} onClose={() => setAssign(null)} onDone={st.reload} />}
      {mem && <MembershipModal client={mem} plans={st.data?.plans || []} onClose={() => setMem(null)} onDone={st.reload} />}
    </Page>
  );
}

function CreateMemberModal({ kind, onClose, onDone, onAdminSuccess }) {
  const toast = useToast();
  const [f, setF] = useState({ full_name: '', email: '', phone: '', password: 'Password123!' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      if (kind === 'admin') {
        const res = await q(supabase.rpc('admin_create_staff_admin', {
          p_email: f.email.trim(),
          p_full_name: f.full_name.trim(),
          p_phone: f.phone.trim() || null,
        }));
        toast('Admin account created successfully');
        if (onAdminSuccess) {
          onAdminSuccess(res);
        } else {
          onDone();
          onClose();
        }
      } else {
        await q(supabase.rpc('admin_create_member_user', {
          p_email: f.email.trim(),
          p_full_name: f.full_name.trim(),
          p_role: kind,
          p_phone: f.phone.trim() || null,
          p_password: f.password || 'Password123!',
        }));
        toast(`${kind === 'client' ? 'Client' : 'Trainer'} created successfully`);
        onDone();
        onClose();
      }
    } catch (e) {
      setErr(niceError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={`Create ${kind === 'client' ? 'Client' : kind === 'trainer' ? 'Trainer' : 'Admin'}`}>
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
        {kind === 'admin' ? (
          <div className="next-steps-box" style={{ margin: '8px 0 14px' }}>
            <span style={{ fontSize: '0.82rem', color: 'var(--fg)', display: 'block', fontWeight: 600 }}>Default Initial Password:</span>
            <code className="cred-code" style={{ display: 'inline-block', marginTop: 4 }}>Password123!</code>
            <small className="mut" style={{ display: 'block', marginTop: 6, fontSize: '0.78rem' }}>
              A 6-digit numeric invitation code will be generated upon creation. The admin will use it to activate their account and access the dashboard.
            </small>
          </div>
        ) : (
          <label>
            Initial Password
            <input required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
            <small className="mut">Default: Password123! · Auto-approved, no email verification needed</small>
          </label>
        )}
        {err && <div className="err" role="alert" style={{ marginBottom: 12 }}>{err}</div>}
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 14, gap: 10 }}>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn p" disabled={busy}>
            {busy ? 'Creating…' : `Create ${kind === 'client' ? 'Client' : kind === 'trainer' ? 'Trainer' : 'Admin'}`}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function AssignModal({ client, onClose, onDone }) {
  const toast = useToast();
  const [t, setT] = useState('');
  const [why, setWhy] = useState('');
  const trainers = useAsync(() => q(supabase.from('trainer_directory').select('id,full_name')), []);
  const go = async (e) => {
    e.preventDefault();
    try {
      await q(supabase.rpc('admin_assign_trainer', { p_client: client.id, p_trainer: t, p_reason: why }));
      toast('Trainer assigned (audited)');
      onDone();
      onClose();
    } catch (err) {
      toast(niceError(err));
    }
  };
  return (
    <Modal open onClose={onClose} title={`Assign trainer to ${client.full_name}`}>
      <p className="legend">
        An admin assignment ends any current assignment immediately and is recorded in the audit log.
      </p>
      <form onSubmit={go}>
        <Async state={trainers}>
          {(rows) => (
            <label>
              Trainer
              <select required value={t} onChange={(e) => setT(e.target.value)}>
                <option value="">Choose a trainer…</option>
                {rows.map((x) => <option key={x.id} value={x.id}>{x.full_name}</option>)}
              </select>
            </label>
          )}
        </Async>
        <label>Reason<input required value={why} onChange={(e) => setWhy(e.target.value)} /></label>
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 14, gap: 10 }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn p">Assign Trainer</button>
        </div>
      </form>
    </Modal>
  );
}

function MembershipModal({ client, plans, onClose, onDone }) {
  const toast = useToast();
  const [f, setF] = useState({ plan_id: '', starts_on: new Date().toISOString().slice(0, 10) });
  const go = async (e) => {
    e.preventDefault();
    const plan = plans.find((p) => p.id === f.plan_id);
    const end = new Date(f.starts_on);
    end.setDate(end.getDate() + plan.duration_days - 1);
    try {
      await q(supabase.from('client_memberships').insert({
        client_id: client.id,
        plan_id: f.plan_id,
        starts_on: f.starts_on,
        ends_on: end.toISOString().slice(0, 10)
      }));
      toast('Membership added successfully');
      onDone();
      onClose();
    } catch (err) {
      toast(niceError(err));
    }
  };
  return (
    <Modal open onClose={onClose} title={`Add membership for ${client.full_name}`}>
      <form onSubmit={go}>
        <label>
          Membership plan
          <select required value={f.plan_id} onChange={(e) => setF({ ...f, plan_id: e.target.value })}>
            <option value="">Choose a plan…</option>
            {plans.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.duration_days} days)</option>)}
          </select>
        </label>
        <label>
          Starts on
          <input type="date" required value={f.starts_on} onChange={(e) => setF({ ...f, starts_on: e.target.value })} />
        </label>
        <p className="legend">The expiration date will be automatically calculated from the plan duration.</p>
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 14, gap: 10 }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn p">Add Membership</button>
        </div>
      </form>
    </Modal>
  );
}
