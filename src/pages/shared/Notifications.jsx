import { useEffect } from 'react';
import { supabase, q } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { Async, Badge, Page, Panel, Table, useAsync, useToast } from '../../components/ui.jsx';
import { fmtDT } from '../../lib/util';

export default function Notifications({ admin }) {
  const { user } = useAuth(); const toast = useToast();
  const st = useAsync(() => q(supabase.from('notifications').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(100)), []);
  const logs = useAsync(() => (admin ? q(supabase.from('notification_delivery_logs').select('*,n:notifications(title,type)').order('created_at', { ascending: false }).limit(100)) : Promise.resolve([])), [admin]);
  useEffect(() => {
    const ch = supabase.channel('notif-' + user.id).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` }, (p) => { toast(p.new.title); st.reload(); }).subscribe();
    return () => { supabase.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.id]);
  const read = async (id) => { await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', id); st.reload(); };
  const all = async () => { await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('user_id', user.id).is('read_at', null); st.reload(); };
  const retry = async (id) => { const { error } = await supabase.from('notification_delivery_logs').update({ status: 'queued', attempts: 0, last_error: null }).eq('id', id); if (error) toast(error.message); else { toast('Queued for retry'); logs.reload(); } };
  return (
    <Page eyebrow="Inbox" title="Notifications" actions={<button className="btn sm" onClick={all}>Mark all read</button>}>
      <Panel><Async state={st} empty="No notifications yet.">{(rows) => (
        <Table rows={rows} cols={[{ label: 'When', render: (r) => fmtDT(r.created_at) }, { label: 'Notification', render: (r) => <><b>{r.title}</b>{r.body && <div className="mut">{r.body}</div>}</> }, { label: '', render: (r) => (r.read_at ? <Badge>Read</Badge> : <button className="btn sm" onClick={() => read(r.id)}>Mark read</button>) }]} />)}</Async></Panel>
      {admin && <Panel title="Delivery log (email and WhatsApp)"><Async state={logs} empty="No deliveries queued yet.">{(rows) => (
        <Table rows={rows} cols={[{ label: 'When', render: (r) => fmtDT(r.created_at) }, { label: 'Notification', render: (r) => r.n?.title }, { label: 'Channel', key: 'channel' },
          { label: 'Status', render: (r) => <Badge tone={r.status === 'sent' ? 'ok' : r.status === 'failed' ? 'bad' : 'warn'}>{r.status}</Badge> }, { label: 'Attempts', key: 'attempts' }, { label: 'Error', render: (r) => r.last_error || '—' },
          { label: '', render: (r) => r.status === 'failed' && <button className="btn sm" onClick={() => retry(r.id)}>Retry</button> }]} />)}</Async></Panel>}
    </Page>
  );
}
