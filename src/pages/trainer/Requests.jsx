import { supabase, q, niceError } from '../../lib/supabase';
import { Async, Badge, Page, Panel, Table, useAsync, useToast } from '../../components/ui.jsx';
import { fmtDT } from '../../lib/util';

export default function Requests() {
  const toast = useToast();
  const st = useAsync(() => q(supabase.from('trainer_requests').select('*,client:profiles!trainer_requests_client_id_fkey(full_name,phone,client_profiles(age,fitness_goal))').order('created_at', { ascending: false })), []);
  const act = async (r, ok) => { try { await q(supabase.rpc('respond_trainer_request', { p_request: r.id, p_accept: ok })); toast(ok ? 'Accepted' : 'Declined'); st.reload(); } catch (e) { toast(niceError(e)); } };
  return (
    <Page eyebrow="Trainer" title="Client requests">
      <p className="legend">If the client already has a trainer, accepting starts a transfer. You will be able to train them once the previous trainer's handover report is submitted and you acknowledge it.</p>
      <Panel><Async state={st} empty="No requests yet.">{(rows) => (
        <Table rows={rows} cols={[{ label: 'Client', render: (r) => r.client?.full_name || 'Client' }, { label: 'Goal', render: (r) => r.client?.client_profiles?.fitness_goal || '—' }, { label: 'Requested', render: (r) => fmtDT(r.created_at) }, { label: 'Status', render: (r) => <Badge tone={r.status === 'accepted' ? 'ok' : r.status === 'pending' ? 'warn' : ''}>{r.status}</Badge> },
          { label: '', render: (r) => r.status === 'pending' && <div className="row"><button className="btn p sm" onClick={() => act(r, true)}>Accept</button><button className="btn danger sm" onClick={() => act(r, false)}>Decline</button></div> }]} />)}</Async></Panel>
    </Page>
  );
}
