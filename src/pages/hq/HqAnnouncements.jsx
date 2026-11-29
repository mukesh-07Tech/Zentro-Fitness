import { useState } from 'react';
import { supabase, q, niceError } from '../../lib/supabase';
import { Async, Badge, Modal, Page, Panel, Table, useAsync, useToast } from '../../components/ui.jsx';
import { fmtDT, isoFromLocal, toLocalInput } from '../../lib/util';
import { Area, Confirm, useCanWrite } from './hq.jsx';

const blank = () => ({ title: '', body: '', audience: 'all', gym_ids: [], plan_ids: [], publish_at: toLocalInput(new Date().toISOString()), expires_at: '', status: 'published' });

export default function HqAnnouncements() {
  const st = useAsync(async () => { const [a, g, p] = await Promise.all([q(supabase.from('announcements').select('*').order('created_at', { ascending: false })), q(supabase.from('gyms').select('id,name').order('name')), q(supabase.from('plans').select('id,name').order('display_order'))]); return { a, g, p }; }, []);
  const canWrite = useCanWrite('announcements'); const toast = useToast(); const [m, setM] = useState(null); const [del, setDel] = useState(null); const [busy, setBusy] = useState(false);
  const tog = (arr, v) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  const save = async () => {
    setBusy(true);
    const row = { title: m.title.trim(), body: m.body.trim(), audience: m.audience, gym_ids: m.audience === 'gyms' ? m.gym_ids : [], plan_ids: m.audience === 'plans' ? m.plan_ids : [], publish_at: isoFromLocal(m.publish_at) || new Date().toISOString(), expires_at: isoFromLocal(m.expires_at), status: m.status };
    try { await q(m.id ? supabase.from('announcements').update(row).eq('id', m.id) : supabase.from('announcements').insert(row)); toast('Announcement saved'); setM(null); st.reload(); } catch (e) { toast(niceError(e)); } finally { setBusy(false); }
  };
  const remove = async () => { try { await q(supabase.from('announcements').delete().eq('id', del.id)); toast('Announcement deleted'); setDel(null); st.reload(); } catch (e) { toast(niceError(e)); } };
  const when = (a) => (a.status !== 'published' ? a.status : new Date(a.publish_at) > new Date() ? 'scheduled' : a.expires_at && new Date(a.expires_at) < new Date() ? 'expired' : 'live');
  return (
    <Area area="announcements"><Page eyebrow="ZENTRO HQ" title="Announcements" actions={canWrite && <button className="btn p sm" onClick={() => setM(blank())}>New announcement</button>}>
      <Async state={st}>{({ a, g, p }) => (<Panel><Table rows={a} empty="No announcements yet." cols={[
        { label: 'Title', render: (x) => <><b>{x.title}</b><div className="mut"><small>{x.body.slice(0, 90)}{x.body.length > 90 ? '…' : ''}</small></div></> },
        { label: 'Audience', render: (x) => (x.audience === 'all' ? 'All gyms' : x.audience === 'gyms' ? `${x.gym_ids.length} gym(s)` : `Plans: ${p.filter((y) => x.plan_ids.includes(y.id)).map((y) => y.name).join(', ')}`) },
        { label: 'Status', render: (x) => <Badge tone={when(x) === 'live' ? 'ok' : when(x) === 'scheduled' ? 'warn' : ''}>{when(x)}</Badge> }, { label: 'Publishes', render: (x) => fmtDT(x.publish_at) }, { label: 'Expires', render: (x) => (x.expires_at ? fmtDT(x.expires_at) : 'Never') },
        { label: '', render: (x) => canWrite && <span className="row"><button className="btn sm" onClick={() => setM({ ...x, publish_at: toLocalInput(x.publish_at), expires_at: toLocalInput(x.expires_at) })}>Edit</button><button className="btn sm danger" onClick={() => setDel(x)}>Delete</button></span> }]} />
        <Modal wide open={!!m} onClose={() => setM(null)} title={m?.id ? 'Edit announcement' : 'New announcement'}>
          {m && (<><label>Title<input value={m.title} maxLength={200} onChange={(e) => setM({ ...m, title: e.target.value })} /></label>
            <label>Message<textarea rows="5" value={m.body} onChange={(e) => setM({ ...m, body: e.target.value })} /></label>
            <div className="fgrid"><label>Audience<select value={m.audience} onChange={(e) => setM({ ...m, audience: e.target.value })}><option value="all">All gyms</option><option value="gyms">Specific gyms</option><option value="plans">Gyms on certain plans</option></select></label>
              <label>Status<select value={m.status} onChange={(e) => setM({ ...m, status: e.target.value })}><option value="published">Published (scheduled by date)</option><option value="draft">Draft</option><option value="archived">Archived</option></select></label>
              <label>Publish at<input type="datetime-local" value={m.publish_at} onChange={(e) => setM({ ...m, publish_at: e.target.value })} /></label>
              <label>Expires (optional)<input type="datetime-local" value={m.expires_at} onChange={(e) => setM({ ...m, expires_at: e.target.value })} /></label></div>
            {m.audience === 'gyms' && <div className="fgrid" style={{ marginTop: 8 }}>{g.map((x) => <label key={x.id} className="row" style={{ alignItems: 'center', gap: 6 }}><input type="checkbox" checked={m.gym_ids.includes(x.id)} onChange={() => setM({ ...m, gym_ids: tog(m.gym_ids, x.id) })} />{x.name}</label>)}</div>}
            {m.audience === 'plans' && <div className="row" style={{ flexWrap: 'wrap', marginTop: 8 }}>{p.map((x) => <label key={x.id} className="row" style={{ alignItems: 'center', gap: 6 }}><input type="checkbox" checked={m.plan_ids.includes(x.id)} onChange={() => setM({ ...m, plan_ids: tog(m.plan_ids, x.id) })} />{x.name}</label>)}</div>}
            <p className="mut"><small>Gym admins see announcements on their dashboard from the publish time until it expires.</small></p>
            <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}><button className="btn" onClick={() => setM(null)}>Cancel</button>
              <button className="btn p" disabled={busy || m.title.trim().length < 3 || !m.body.trim() || (m.audience === 'gyms' && !m.gym_ids.length) || (m.audience === 'plans' && !m.plan_ids.length)} onClick={save}>Save</button></div></>)}
        </Modal></Panel>)}</Async>
      <Confirm open={!!del} onClose={() => setDel(null)} title="Delete this announcement?" danger confirmLabel="Delete" onConfirm={remove}><p className="mut">It disappears for every gym. Consider archiving instead to keep a record.</p></Confirm>
    </Page></Area>
  );
}
