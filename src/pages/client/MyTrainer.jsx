import { supabase, q, niceError } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { Async, Badge, Page, Panel, Table, useAsync, useToast } from '../../components/ui.jsx';
import { fmtD } from '../../lib/util';

export default function MyTrainer() {
  const { user } = useAuth(); const toast = useToast();
  const st = useAsync(async () => {
    const [dir, asg, reqs] = await Promise.all([q(supabase.from('trainer_directory').select('*').order('full_name')), q(supabase.from('trainer_assignments').select('*').eq('client_id', user.id).order('created_at', { ascending: false })), q(supabase.from('trainer_requests').select('*').eq('client_id', user.id).order('created_at', { ascending: false }).limit(10))]);
    return { dir, asg, reqs };
  }, [user.id]);
  const request = async (t) => { try { await q(supabase.rpc('request_trainer', { p_trainer: t.id })); toast('Request sent. The trainer was notified.'); st.reload(); } catch (e) { toast(/duplicate|one_pending/i.test(e.message) ? 'You already have a pending request. Cancel it first.' : niceError(e)); } };
  const cancel = async (r) => { try { await q(supabase.rpc('cancel_trainer_request', { p_request: r.id })); toast('Request cancelled'); st.reload(); } catch (e) { toast(niceError(e)); } };
  return (
    <Page eyebrow="Client" title="My trainer">
      <Async state={st}>{(d) => { const cur = d.asg.find((a) => a.status === 'active' || a.status === 'transferring'); const inc = d.asg.find((a) => a.status === 'pending_handover'); const pending = d.reqs.find((r) => r.status === 'pending'); const name = (id) => d.dir.find((t) => t.id === id)?.full_name || 'Trainer';
        return (<>
          <div className="g2">
            <Panel title="Current trainer">{cur ? <p><b>{name(cur.trainer_id)}</b> since {fmtD(cur.started_at)} {cur.status === 'transferring' && <Badge tone="warn">transfer in progress</Badge>}</p> : <p className="mut">You do not have a trainer yet. Choose one below.</p>}
              {inc && <p>Incoming trainer: <b>{name(inc.trainer_id)}</b>. They start after the handover is completed.</p>}</Panel>
            <Panel title="My requests"><Table rows={d.reqs} empty="No requests yet." cols={[{ label: 'Trainer', render: (r) => name(r.trainer_id) }, { label: 'Status', render: (r) => <Badge tone={r.status === 'accepted' ? 'ok' : r.status === 'pending' ? 'warn' : ''}>{r.status}</Badge> }, { label: '', render: (r) => r.status === 'pending' && <button className="btn sm" onClick={() => cancel(r)}>Cancel</button> }]} /></Panel>
          </div>
          <Panel title={cur ? 'Request a different trainer' : 'Available trainers'}>
            {cur && <p className="legend">Your current trainer must hand over your records before the new trainer can start. Your history is preserved.</p>}
            <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(260px,1fr))' }}>{d.dir.filter((t) => t.id !== cur?.trainer_id).map((t) => (
              <div className="card" key={t.id}><div className="b"><h3>{t.full_name}</h3><div className="meta"><span>{t.experience_years ?? '—'} yrs</span></div><p><b>{t.specialization || 'General fitness'}</b></p><p>{t.bio}</p><p className="mut">{t.certifications}</p><button className="btn p sm" disabled={!!pending} onClick={() => request(t)}>{cur ? 'Request change' : 'Request trainer'}</button></div></div>))}</div>
            {!d.dir.length && <div className="mut empty">No trainers are available yet.</div>}
          </Panel></>); }}</Async>
    </Page>
  );
}
