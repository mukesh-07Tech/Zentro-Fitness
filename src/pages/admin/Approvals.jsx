import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { supabase, q, niceError } from '../../lib/supabase';
import { Async, Badge, Modal, Page, Panel, Table, useAsync, useToast } from '../../components/ui.jsx';
import { fmtDT } from '../../lib/util';

export default function Approvals() {
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const roleFilter = sp.get('role') || 'all';
  const st = useAsync(() => q(supabase.from('profiles').select('*,client_profiles(*),trainer_profiles(*)').eq('approval_status', 'pending').order('created_at')), []);
  const [rej, setRej] = useState(null); const [reason, setReason] = useState('');
  const review = async (id, status, why) => { try { await q(supabase.rpc('review_account', { p_user: id, p_status: status, p_reason: why || null })); toast(status === 'approved' ? 'Approved. The user was notified.' : 'Rejected'); setRej(null); setReason(''); st.reload(); } catch (e) { toast(niceError(e)); } };
  const detail = (p) => (p.requested_role === 'trainer' ? `${p.trainer_profiles?.specialization || '—'} · ${p.trainer_profiles?.experience_years ?? '—'} yrs · ${p.trainer_profiles?.certifications || 'no certifications listed'} · ${p.trainer_profiles?.qualifications || ''}` : `Age ${p.client_profiles?.age ?? '—'} · Goal: ${p.client_profiles?.fitness_goal || '—'}`);

  return (
    <Page eyebrow="Admin" title="Approval requests">
      <div className="filter-bar" style={{ marginBottom: 16 }}>
        <select value={roleFilter} onChange={(e) => { const n = new URLSearchParams(sp); if (e.target.value === 'all') n.delete('role'); else n.set('role', e.target.value); setSp(n); }}>
          <option value="all">All roles</option>
          <option value="client">Clients only</option>
          <option value="trainer">Trainers only</option>
        </select>
        {roleFilter !== 'all' && (
          <button className="btn sm ghost" onClick={() => { const n = new URLSearchParams(sp); n.delete('role'); setSp(n); }}>Reset</button>
        )}
      </div>
      <Panel><Async state={st} empty="No pending requests.">{(rows) => {
        const filtered = roleFilter === 'all' ? rows : rows.filter((r) => r.requested_role === roleFilter);
        return (
          <Table rows={filtered} empty={`No pending ${roleFilter === 'all' ? '' : roleFilter} requests.`} cols={[{ label: 'Name', key: 'full_name' }, { label: 'Type', render: (p) => <Badge tone={p.requested_role === 'trainer' ? 'warn' : ''}>{p.requested_role}</Badge> }, { label: 'Email', key: 'email' }, { label: 'Phone', key: 'phone' }, { label: 'Details', render: detail }, { label: 'Registered', render: (p) => fmtDT(p.created_at) },
            { label: '', render: (p) => <div className="row" style={{ gap: 6 }}><button className="btn p sm" onClick={() => review(p.id, 'approved')}>Approve</button><button className="btn danger sm" onClick={() => setRej(p)}>Reject</button></div> }]} />
        );
      }}</Async></Panel>
      <Modal open={!!rej} onClose={() => setRej(null)} title={`Reject ${rej?.full_name}`}><textarea rows="3" placeholder="Reason (shown to the applicant)" value={reason} onChange={(e) => setReason(e.target.value)} /><button className="btn danger" disabled={!reason.trim()} onClick={() => review(rej.id, 'rejected', reason)}>Reject application</button></Modal>
    </Page>
  );
}
