import { useState } from 'react';
import { supabase, q } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { Async, Page, useAsync } from '../../components/ui.jsx';
import ClientReports from '../../components/ClientReports.jsx';

export default function TrainerReports() {
  const { user } = useAuth(); const [client, setClient] = useState('');
  const st = useAsync(async () => (await q(supabase.from('trainer_assignments').select('client:profiles!trainer_assignments_client_id_fkey(id,full_name)').eq('trainer_id', user.id).in('status', ['active', 'transferring']))).map((a) => a.client).filter(Boolean), [user.id]);
  return (
    <Page eyebrow="Trainer" title="Reports">
      <Async state={st} empty="No assigned clients yet.">{(list) => (<>
        <label style={{ maxWidth: 340 }}>Client<select value={client} onChange={(e) => setClient(e.target.value)}><option value="">Choose a client…</option>{list.map((c) => <option key={c.id} value={c.id}>{c.full_name}</option>)}</select></label>
        {client && <ClientReports key={client} clientId={client} name={list.find((c) => c.id === client)?.full_name} />}</>)}</Async>
    </Page>
  );
}
