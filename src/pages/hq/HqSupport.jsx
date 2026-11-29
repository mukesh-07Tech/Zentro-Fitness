import { useState } from 'react';
import { supabase, q, niceError } from '../../lib/supabase';
import { Badge, Modal, Page, Panel, Table, useAsync, useToast } from '../../components/ui.jsx';
import { useAuth } from '../../contexts/AuthContext';
import { fmtDT } from '../../lib/util';
import { Area, GymLink, Pager, useCanWrite, usePaged } from './hq.jsx';

export const TICKET_TONE = { open: 'warn', pending: '', resolved: 'ok', closed: '' };

// Thread view shared by HQ and the gym-side Support page.
export function Thread({ ticket, staff, onChanged }) {
  const toast = useToast(); const { user } = useAuth(); const canWrite = useCanWrite('support');
  const msgs = useAsync(() => q(supabase.from('support_ticket_messages').select('*').eq('ticket_id', ticket.id).order('created_at')), [ticket.id]);
  const [body, setBody] = useState(''); const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!body.trim()) return; setBusy(true);
    try { await q(supabase.from('support_ticket_messages').insert({ ticket_id: ticket.id, body: body.trim() })); setBody(''); msgs.reload(); onChanged?.(); } catch (e) { toast(niceError(e)); } finally { setBusy(false); }
  };
  const patch = async (p, m) => { try { await q(supabase.from('support_tickets').update(p).eq('id', ticket.id)); toast(m); onChanged?.(); } catch (e) { toast(niceError(e)); } };
  return (<>
    {staff && canWrite && <div className="row" style={{ flexWrap: 'wrap', marginBottom: 10 }}>
      <select value={ticket.status} onChange={(e) => patch({ status: e.target.value, closed_at: e.target.value === 'closed' ? new Date().toISOString() : null }, 'Status updated')} aria-label="Status">{['open', 'pending', 'resolved', 'closed'].map((s) => <option key={s}>{s}</option>)}</select>
      <select value={ticket.priority} onChange={(e) => patch({ priority: e.target.value }, 'Priority updated')} aria-label="Priority">{['low', 'normal', 'high', 'urgent'].map((s) => <option key={s}>{s}</option>)}</select>
      <button className="btn sm" onClick={() => patch({ assigned_to: ticket.assigned_to === user.id ? null : user.id }, ticket.assigned_to === user.id ? 'Unassigned' : 'Assigned to you')}>{ticket.assigned_to === user.id ? 'Unassign me' : 'Assign to me'}</button></div>}
    <div style={{ maxHeight: 340, overflow: 'auto' }}>{(msgs.data || []).map((m) => (
      <div key={m.id} className="box" style={{ marginBottom: 8, borderLeft: m.is_staff ? '3px solid var(--acc)' : undefined }}><small className="mut">{m.is_staff ? 'ZENTRO support' : 'Gym'} · {fmtDT(m.created_at)}</small><div style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div></div>))}
      {!msgs.loading && !msgs.data?.length && <div className="mut empty">No messages yet.</div>}</div>
    {ticket.status !== 'closed' ? (<><label style={{ marginTop: 8 }}>Reply<textarea rows="3" value={body} onChange={(e) => setBody(e.target.value)} maxLength={5000} /></label>
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 8 }}><button className="btn p" disabled={busy || !body.trim()} onClick={send}>{busy ? 'Sending…' : 'Send reply'}</button></div></>) : <p className="mut">This ticket is closed.</p>}
  </>);
}

export default function HqSupport() {
  const [status, setStatus] = useState('active'); const [priority, setPriority] = useState(''); const [gym, setGym] = useState(''); const [open, setOpen] = useState(null); const [neu, setNeu] = useState(null);
  const canWrite = useCanWrite('support'); const toast = useToast();
  const gyms = useAsync(() => q(supabase.from('gyms').select('id,name').order('name')), []);
  const p = usePaged((a, b) => { let x = supabase.from('support_tickets').select('*, gyms(name)', { count: 'exact' }).order('updated_at', { ascending: false }).range(a, b);
    if (status === 'active') x = x.in('status', ['open', 'pending']); else if (status) x = x.eq('status', status); if (priority) x = x.eq('priority', priority); if (gym) x = x.eq('gym_id', gym); return x; }, [status, priority, gym]);
  const create = async () => {
    try { await q(supabase.from('support_tickets').insert({ gym_id: neu.gym_id, subject: neu.subject, priority: neu.priority })); toast('Ticket created'); setNeu(null); p.reload(); } catch (e) { toast(niceError(e)); }
  };
  return (
    <Area area="support"><Page eyebrow="ZENTRO HQ" title="Support tickets" actions={canWrite && <button className="btn p sm" onClick={() => setNeu({ gym_id: '', subject: '', priority: 'normal' })}>New ticket</button>}>
      <Panel>
        <div className="row" style={{ marginBottom: 12, flexWrap: 'wrap' }}>
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="active">Open and pending</option><option value="">All</option>{['open', 'pending', 'resolved', 'closed'].map((s) => <option key={s}>{s}</option>)}</select>
          <select value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Priority"><option value="">Any priority</option>{['low', 'normal', 'high', 'urgent'].map((s) => <option key={s}>{s}</option>)}</select>
          <select value={gym} onChange={(e) => setGym(e.target.value)} aria-label="Gym"><option value="">All gyms</option>{(gyms.data || []).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
        </div>
        {p.error ? <div className="box">{p.error}</div> : <Table rows={p.rows} empty={p.loading ? 'Loading…' : 'No tickets.'} cols={[{ label: '#', render: (t) => t.ticket_no }, { label: 'Subject', render: (t) => <button className="btn sm" onClick={() => setOpen(t)}>{t.subject}</button> }, { label: 'Gym', render: (t) => <GymLink id={t.gym_id} name={t.gyms?.name} /> },
          { label: 'Priority', render: (t) => <Badge tone={['high', 'urgent'].includes(t.priority) ? 'bad' : ''}>{t.priority}</Badge> }, { label: 'Status', render: (t) => <Badge tone={TICKET_TONE[t.status]}>{t.status}</Badge> }, { label: 'Updated', render: (t) => fmtDT(t.updated_at) }]} />}
        <Pager p={p} />
      </Panel>
      <Modal wide open={!!open} onClose={() => setOpen(null)} title={open ? `#${open.ticket_no}: ${open.subject}` : ''}>{open && <Thread ticket={open} staff onChanged={() => { p.reload(); supabase.from('support_tickets').select('*, gyms(name)').eq('id', open.id).single().then(({ data }) => data && setOpen(data)); }} />}</Modal>
      <Modal open={!!neu} onClose={() => setNeu(null)} title="New ticket for a gym">
        {neu && (<><label>Gym<select value={neu.gym_id} onChange={(e) => setNeu({ ...neu, gym_id: e.target.value })}><option value="">Choose…</option>{(gyms.data || []).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
          <label>Subject<input value={neu.subject} onChange={(e) => setNeu({ ...neu, subject: e.target.value })} /></label>
          <label>Priority<select value={neu.priority} onChange={(e) => setNeu({ ...neu, priority: e.target.value })}>{['low', 'normal', 'high', 'urgent'].map((s) => <option key={s}>{s}</option>)}</select></label>
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}><button className="btn" onClick={() => setNeu(null)}>Cancel</button><button className="btn p" disabled={!neu.gym_id || neu.subject.trim().length < 3} onClick={create}>Create</button></div></>)}
      </Modal>
    </Page></Area>
  );
}
