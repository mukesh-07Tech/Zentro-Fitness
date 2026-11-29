import { useCallback, useState } from 'react';
import { ScanLine } from 'lucide-react';
import { supabase, q } from '../../lib/supabase';
import { submitAttendanceScan } from '../../lib/qrAttendance';
import { useAuth } from '../../contexts/AuthContext';
import QrScanner from '../../components/QrScanner.jsx';
import { Async, Badge, Page, Panel, Table, useAsync, useToast } from '../../components/ui.jsx';
import { fmtDT, fmtT } from '../../lib/util';

const MESSAGES = {
  invalid_or_expired_qr: "This QR code is invalid or has expired. Ask your trainer to show today's code.", wrong_trainer: 'This code belongs to a different trainer than the one assigned to you.',
  already_checked_in: 'You are already checked in. Scan the CHECK-OUT code when you leave.', not_checked_in: 'You have not checked in yet. Scan the CHECK-IN code first.', too_soon: 'You checked in less than a minute ago. Please wait a moment before checking out.',
  client_not_approved: 'Your account is not active.', bad_signature: 'This QR code is not valid.', expired: 'This QR code has expired.', malformed: 'That does not look like a ZENTRO QR code.', rate_limited: 'Too many attempts. Please wait a minute.', unauthorized: 'Please sign in again.',
};

export default function Scanner() {
  const { user } = useAuth(); const toast = useToast();
  const [open, setOpen] = useState(false); const [manual, setManual] = useState(''); const [busy, setBusy] = useState(false); const [note, setNote] = useState(null);
  const st = useAsync(() => q(supabase.from('attendance_records').select('*,trainer:profiles!attendance_records_trainer_id_fkey(full_name)').eq('client_id', user.id).order('check_in_at', { ascending: false }).limit(30)), [user.id]);

  const submit = useCallback(async (token) => {
    try {
      const { data } = await submitAttendanceScan(token);
      st.reload();
      const t = fmtT(data.at);
      return data.action === 'check_in'
        ? { ok: true, message: `Checked in at ${t}. Have a great workout!` }
        : { ok: true, message: `Checked out at ${t}${data.minutes ? ` after ${data.minutes} min` : ''}. See you next time!` };
    } catch (err) {
      const msg = err.message || '';
      const code = Object.keys(MESSAGES).find((k) => msg.includes(k)) || 'error';
      return { ok: false, message: MESSAGES[code] || err.message || 'Could not record attendance. Please try again.' };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const open1 = st.data?.find((a) => !a.check_out_at && !a.missed && a.gym_date === new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }));
  return (
    <Page eyebrow="Client" title="Check in / check out">
      <Panel>
        <div className="row" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
          <div><h3>{open1 ? `You are inside since ${fmtT(open1.check_in_at)}` : 'You are not checked in'}</h3>
            <p className="mut">{open1 ? 'When you finish, scan your trainer’s CHECK-OUT code.' : 'On arrival, scan your trainer’s CHECK-IN code.'}</p></div>
          <button className="btn p" onClick={() => setOpen(true)}><ScanLine size={18} />&nbsp;{open1 ? 'Scan check-out QR' : 'Scan check-in QR'}</button>
        </div>
        <p className="legend">Each trainer shows two codes: CHECK IN and CHECK OUT. They change every day. Times are recorded by the server, not your phone.</p>
        {note && <div className={note.ok ? 'kpi' : 'box'} role="status">{note.text}</div>}
        <details><summary>Camera not working? Enter 8-character code</summary>
          <form style={{ display: 'flex', gap: 10, marginTop: 12, alignItems: 'center', flexWrap: 'wrap' }} onSubmit={async (e) => { e.preventDefault(); if (!manual.trim()) return; setBusy(true); const r = await submit(manual); setBusy(false); setNote({ ok: r.ok, text: r.message }); if (r.ok) { toast(r.message); setManual(''); } }}>
            <input type="text" maxLength={36} value={manual} onChange={(e) => setManual(e.target.value)} placeholder="e.g. Abx321h5" style={{ fontFamily: 'monospace', fontSize: '1.1rem', letterSpacing: '0.15em', maxWidth: 220 }} />
            <button className="btn sm p" disabled={busy || !manual.trim()}>Submit code</button>
          </form></details>
      </Panel>
      <QrScanner open={open} onClose={() => setOpen(false)} onScan={submit} title="Scan check-in / check-out" hint="Point at your trainer’s QR code" />
      <Panel title="My attendance"><Async state={st} empty="No attendance yet.">{(rows) => <Table rows={rows} cols={[{ label: 'Date', key: 'gym_date' }, { label: 'Trainer', render: (r) => r.trainer?.full_name }, { label: 'In', render: (r) => fmtDT(r.check_in_at) }, { label: 'Out', render: (r) => (r.check_out_at ? fmtDT(r.check_out_at) : <Badge tone={r.missed ? 'bad' : 'warn'}>{r.missed ? 'missed' : 'open'}</Badge>) }]} />}</Async></Panel>
    </Page>
  );
}
