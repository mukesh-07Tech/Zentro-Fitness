import { supabase, q, niceError } from '../../lib/supabase';
import { Async, Badge, Page, Panel, Table, useAsync, useToast } from '../../components/ui.jsx';
import { daysAgoStr, fmtDT } from '../../lib/util';

export default function QrAdmin() {
  const toast = useToast();
  const st = useAsync(() => q(supabase.from('qr_attendance_tokens').select('*,trainer:profiles!qr_attendance_tokens_trainer_id_fkey(full_name)').gte('gym_date', daysAgoStr(3)).order('created_at', { ascending: false })), []);
  const kill = async (t) => { if (!window.confirm('Invalidate this code? Clients will not be able to use it. The trainer can create a new one.')) return; const { error } = await supabase.from('qr_attendance_tokens').delete().eq('id', t.id); if (error) toast(niceError(error)); else { toast('Code invalidated'); st.reload(); } };
  return (
    <Page eyebrow="Admin" title="QR codes">
      <p className="legend">Each trainer gets one CHECK IN and one CHECK OUT code per day. The signed code text is never shown here. You can invalidate a code that may have leaked.</p>
      <Panel><Async state={st} empty="No codes issued in the last 3 days.">{(rows) => (
        <Table rows={rows} cols={[{ label: 'Trainer', render: (t) => t.trainer?.full_name }, { label: 'Type', render: (t) => <Badge tone={t.kind === 'in' ? 'ok' : 'warn'}>{t.kind === 'in' ? 'check in' : 'check out'}</Badge> }, { label: 'Date', key: 'gym_date' }, { label: 'Created', render: (t) => fmtDT(t.created_at) },
          { label: 'Status', render: (t) => (new Date(t.expires_at) > new Date() ? <Badge tone="ok">active</Badge> : <Badge>expired</Badge>) }, { label: '', render: (t) => new Date(t.expires_at) > new Date() && <button className="btn danger sm" onClick={() => kill(t)}>Invalidate</button> }]} />)}</Async></Panel>
    </Page>
  );
}
