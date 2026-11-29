import { useState } from 'react';
import { supabase, q } from '../../lib/supabase';
import { Modal, Page, Panel, Table, Tabs, useAsync } from '../../components/ui.jsx';
import { fmtDT } from '../../lib/util';
import { Area, Confirm, useCanWrite, useRpc } from './hq.jsx';

export default function HqApplications() {
  const [tab, setTab] = useState('pending'); const [open, setOpen] = useState(null); const [rejecting, setRejecting] = useState(null);
  const canWrite = useCanWrite('gyms'); const [call, busy] = useRpc();
  const st = useAsync(() => q(supabase.from('gym_applications').select('*, plans(name)').eq('status', tab).order('created_at', { ascending: false })), [tab]);
  const plans = useAsync(() => q(supabase.from('plans').select('id,name,trial_days,status').neq('status', 'archived').order('display_order')), []);
  const [f, setF] = useState({});
  const review = (a) => { setOpen(a); setF({ plan_id: a.plan_id || '', cycle: a.billing_cycle, trial_days: '', copy: false }); };
  const approve = () => call('hq_review_application', { p_app: open.id, p_decision: 'approve', p_plan: f.plan_id || null, p_cycle: f.cycle, p_trial_days: f.trial_days ? Number(f.trial_days) : null, p_copy_library: !!f.copy }, 'Gym approved and created', () => { setOpen(null); st.reload(); });
  return (
    <Area area="gyms"><Page eyebrow="ZENTRO HQ" title="Gym applications">
      <Tabs tabs={[['pending', 'Pending'], ['approved', 'Approved'], ['rejected', 'Rejected']]} value={tab} onChange={setTab} />
      <Panel>
        <Table rows={st.data || []} empty={st.loading ? 'Loading…' : `No ${tab} applications.`} cols={[
          { label: 'Gym', key: 'gym_name' }, { label: 'Owner', render: (r) => <>{r.owner_name}<div className="mut"><small>{r.owner_email}</small></div></> },
          { label: 'City', render: (r) => [r.city, r.state].filter(Boolean).join(', ') || '—' }, { label: 'Plan', render: (r) => r.plans?.name || 'Not chosen' },
          { label: 'Applied', render: (r) => fmtDT(r.created_at) }, { label: '', render: (r) => <button className="btn sm" onClick={() => review(r)}>{tab === 'pending' ? 'Review' : 'View'}</button> }]} />
      </Panel>
      {open && (
        <Modal wide open onClose={() => setOpen(null)} title={`Application: ${open.gym_name}`}>
          <div className="fgrid">
            {[['Gym', open.gym_name], ['Legal name', open.legal_name], ['Owner', open.owner_name], ['Email', open.owner_email], ['Phone', open.owner_phone], ['Address', [open.address, open.city, open.state, open.postal_code].filter(Boolean).join(', ')],
              ['GST number', open.gst_number], ['Website', open.website], ['Preferred code', open.desired_slug], ['Message', open.message]].map(([k, v]) => <div key={k}><small className="mut">{k}</small><div>{v || '—'}</div></div>)}
          </div>
          {open.status === 'rejected' && <div className="box bad" style={{ marginTop: 12 }}>Rejected: {open.rejection_reason}</div>}
          {open.status === 'pending' && canWrite && (<>
            <h4 style={{ margin: '16px 0 8px' }}>Initial subscription</h4>
            <div className="fgrid">
              <label>Plan<select value={f.plan_id} onChange={(e) => setF({ ...f, plan_id: e.target.value })}><option value="">Use the applicant&apos;s choice</option>{(plans.data || []).map((p) => <option key={p.id} value={p.id}>{p.name}{p.status !== 'active' ? ` (${p.status})` : ''}</option>)}</select></label>
              <label>Billing<select value={f.cycle} onChange={(e) => setF({ ...f, cycle: e.target.value })}><option value="monthly">Monthly</option><option value="annual">Annual</option></select></label>
              <label>Trial days (blank = plan default)<input type="number" min="1" max="365" value={f.trial_days} onChange={(e) => setF({ ...f, trial_days: e.target.value })} /></label>
              <label className="row" style={{ alignItems: 'center', gap: 8 }}><input type="checkbox" checked={f.copy} onChange={(e) => setF({ ...f, copy: e.target.checked })} />Copy the starter exercise and verified food library</label>
            </div>
            <p className="mut"><small>Whether the gym starts on a trial or must pay first follows the platform onboarding setting (Settings).</small></p>
            <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
              <button className="btn danger" onClick={() => setRejecting(open)}>Reject</button>
              <button className="btn p" disabled={busy} onClick={approve}>{busy ? 'Creating…' : 'Approve and create gym'}</button>
            </div>
          </>)}
        </Modal>)}
      <Confirm open={!!rejecting} onClose={() => setRejecting(null)} title="Reject application" danger reason="required" reasonLabel="Reason shown to the applicant" confirmLabel="Reject" busy={busy}
        onConfirm={(reason) => call('hq_review_application', { p_app: rejecting.id, p_decision: 'reject', p_reason: reason }, 'Application rejected', () => { setRejecting(null); setOpen(null); st.reload(); })}>
        <p className="mut">The applicant is notified and may apply again.</p></Confirm>
    </Page></Area>
  );
}
