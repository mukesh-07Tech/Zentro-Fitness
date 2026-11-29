import { useState } from 'react';
import { supabase, q, niceError } from '../../lib/supabase';
import { Badge, Modal, Page, Panel, Table, useAsync, useToast } from '../../components/ui.jsx';
import { fmtDT } from '../../lib/util';
import { Thread, TICKET_TONE } from '../hq/HqSupport.jsx';

// A gym admin's line to FORGE HQ support. RLS limits every ticket and message to the admin's own gym.
export default function Support() {
  const st = useAsync(() => q(supabase.from('support_tickets').select('*').order('updated_at', { ascending: false })), []);
  const toast = useToast(); const [neu, setNeu] = useState(null); const [open, setOpen] = useState(null); const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    try {
      const t = await q(supabase.from('support_tickets').insert({ subject: neu.subject.trim(), priority: neu.priority }).select().single());
      await q(supabase.from('support_ticket_messages').insert({ ticket_id: t.id, body: neu.body.trim() }));
      toast('Ticket sent'); setNeu(null); st.reload();
    } catch (e) { toast(niceError(e)); } finally { setBusy(false); }
  };
  return (
    <Page eyebrow="Account" title="Support" actions={<button className="btn p sm" onClick={() => setNeu({ subject: '', body: '', priority: 'normal' })}>New ticket</button>}>
      <Panel><Table rows={st.data || []} empty={st.loading ? 'Loading…' : 'No tickets yet. Create one if you need help from ZENTRO support.'} cols={[{ label: '#', render: (t) => t.ticket_no }, { label: 'Subject', render: (t) => <button className="btn sm" onClick={() => setOpen(t)}>{t.subject}</button> },
        { label: 'Priority', key: 'priority' }, { label: 'Status', render: (t) => <Badge tone={TICKET_TONE[t.status]}>{t.status}</Badge> }, { label: 'Updated', render: (t) => fmtDT(t.updated_at) }]} /></Panel>
      <Modal wide open={!!open} onClose={() => setOpen(null)} title={open ? `#${open.ticket_no}: ${open.subject}` : ''}>{open && <Thread ticket={open} onChanged={st.reload} />}</Modal>
      <Modal open={!!neu} onClose={() => setNeu(null)} title="New support ticket">
        {neu && (<><label>Subject<input value={neu.subject} maxLength={200} onChange={(e) => setNeu({ ...neu, subject: e.target.value })} /></label>
          <label>Priority<select value={neu.priority} onChange={(e) => setNeu({ ...neu, priority: e.target.value })}>{['low', 'normal', 'high', 'urgent'].map((p) => <option key={p}>{p}</option>)}</select></label>
          <label>How can we help?<textarea rows="5" value={neu.body} onChange={(e) => setNeu({ ...neu, body: e.target.value })} maxLength={5000} /></label>
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}><button className="btn" onClick={() => setNeu(null)}>Cancel</button><button className="btn p" disabled={busy || neu.subject.trim().length < 3 || !neu.body.trim()} onClick={create}>Send</button></div></>)}
      </Modal>
    </Page>
  );
}
