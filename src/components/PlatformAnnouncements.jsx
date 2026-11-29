import { supabase, q } from '../lib/supabase';
import { Panel, useAsync } from './ui.jsx';
import { fmtD } from '../lib/util';

// Announcements from FORGE HQ for this gym's admins. RLS returns only those targeted at this gym or its plan that are published and not expired.
export default function PlatformAnnouncements() {
  const st = useAsync(() => q(supabase.from('announcements').select('id,title,body,publish_at').order('publish_at', { ascending: false }).limit(3)).catch(() => []), []);
  if (!st.data?.length) return null;
  return (<Panel title="Announcements from ZENTRO">{st.data.map((a) => <div key={a.id} style={{ padding: '6px 0' }}><b>{a.title}</b> <span className="mut"><small>{fmtD(a.publish_at)}</small></span><div style={{ whiteSpace: 'pre-wrap' }}>{a.body}</div></div>)}</Panel>);
}
