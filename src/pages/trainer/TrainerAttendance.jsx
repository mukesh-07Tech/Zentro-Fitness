import { useCallback, useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Maximize2, RefreshCw } from 'lucide-react';
import { supabase, q } from '../../lib/supabase';
import { getTrainerQrCode } from '../../lib/qrAttendance';
import { Async, Badge, Kpi, Modal, Page, Panel, RangePicker, Table, defaultRange, useAsync, useToast } from '../../components/ui.jsx';
import { fmtDT, todayStr } from '../../lib/util';

const LABEL = { in: 'Check in', out: 'Check out' };

function CodeCard({ kind }) {
  const toast = useToast();
  const [code, setCode] = useState(null); const [err, setErr] = useState(''); const [big, setBig] = useState(false); const [busy, setBusy] = useState(false);
  const load = useCallback(async (rotate = false) => {
    setBusy(true); setErr('');
    try {
      const data = await getTrainerQrCode(kind, rotate);
      setCode(data);
      if (rotate) toast(`New ${LABEL[kind].toLowerCase()} code created. The old one no longer works.`);
    } catch (e) {
      setErr(e.message || 'Failed to generate QR code');
      setCode(null);
    } finally {
      setBusy(false);
    }
  }, [kind, toast]);
  useEffect(() => { load(); }, [load]);
  return (
    <Panel>
      <div className="qrcard">
        <div className={'qrtag ' + kind}>{LABEL[kind]}</div>
        {err && <div className="box">{err}</div>}
        {code && (
          <div className="qrbox">
            <QRCodeSVG
              value={code.token}
              size={220}
              level="H"
              imageSettings={{
                src: '/favicon.png',
                height: 42,
                width: 42,
                excavate: true,
              }}
            />
          </div>
        )}
        {!code && !err && <div className="mut">Creating code…</div>}
        {code && (
          <>
            <div
              style={{
                fontFamily: 'monospace',
                fontSize: '1.25rem',
                fontWeight: 'bold',
                letterSpacing: '0.18em',
                background: 'rgba(198, 255, 61, 0.1)',
                border: '1px solid var(--acc)',
                color: 'var(--acc)',
                padding: '6px 16px',
                borderRadius: '4px',
              }}
            >
              {code.code_text || code.token}
            </div>
            <p className="legend">Valid {code.gym_date} until midnight (IST)</p>
          </>
        )}
        <div className="row" style={{ justifyContent: 'center' }}>
          <button className="btn sm" disabled={!code} onClick={() => setBig(true)}><Maximize2 size={14} />&nbsp;Full screen</button>
          <button className="btn sm" disabled={busy} onClick={() => { if (window.confirm(`Create a new ${LABEL[kind].toLowerCase()} code? The current one will stop working.`)) load(true); }}><RefreshCw size={14} />&nbsp;New code</button>
        </div>
      </div>
      <Modal open={big} onClose={() => setBig(false)} title={LABEL[kind] + ' code'}>
        {code && (
          <div style={{ display: 'grid', justifyItems: 'center', gap: 14 }}>
            <div className="qrbox" style={{ background: '#fff', padding: 18, lineHeight: 0 }}>
              <QRCodeSVG
                value={code.token}
                size={Math.min(360, window.innerWidth - 120)}
                level="H"
                imageSettings={{
                  src: '/favicon.png',
                  height: 60,
                  width: 60,
                  excavate: true,
                }}
              />
            </div>
            <div
              style={{
                fontFamily: 'monospace',
                fontSize: '1.5rem',
                fontWeight: 'bold',
                letterSpacing: '0.2em',
                background: 'rgba(198, 255, 61, 0.1)',
                border: '1px solid var(--acc)',
                color: 'var(--acc)',
                padding: '8px 22px',
                borderRadius: '4px',
              }}
            >
              {code.code_text || code.token}
            </div>
            <p className="legend">Show this to clients {kind === 'in' ? 'as they arrive' : 'as they leave'}.</p>
          </div>
        )}
      </Modal>
    </Panel>
  );
}

export default function TrainerAttendance() {
  const [range, setRange] = useState(defaultRange(7));
  const st = useAsync(() => q(supabase.from('attendance_records').select('*,client:profiles!attendance_records_client_id_fkey(full_name)').gte('gym_date', range.from).lte('gym_date', range.to).order('check_in_at', { ascending: false }).limit(500)), [range.from, range.to]);
  useEffect(() => {
    const ch = supabase.channel('trainer-att').on('postgres_changes', { event: '*', schema: 'public', table: 'attendance_records' }, () => { st.reload(); }).subscribe();
    return () => { supabase.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <Page eyebrow="Trainer" title="Attendance & QR codes" actions={<RangePicker value={range} onChange={setRange} />}>
      <p className="legend">Show the CHECK IN code when clients arrive and the CHECK OUT code when they leave. Codes are signed, belong to you, and expire at midnight. Only your assigned clients can use them.</p>
      <div className="qrcards"><CodeCard kind="in" /><CodeCard kind="out" /></div>
      <Panel title="Attendance of my clients"><Async state={st}>{(rows) => (<>
        <div className="kpis"><Kpi label="Sessions" value={rows.length} /><Kpi label="Inside now" value={rows.filter((r) => !r.check_out_at && !r.missed && r.gym_date === todayStr()).length} /><Kpi label="Missed check-outs" value={rows.filter((r) => !r.check_out_at && (r.missed || r.gym_date < todayStr())).length} /></div>
        <Table rows={rows} empty="No attendance in this period." cols={[{ label: 'Date', key: 'gym_date' }, { label: 'Client', render: (r) => r.client?.full_name }, { label: 'In', render: (r) => fmtDT(r.check_in_at) }, { label: 'Out', render: (r) => (r.check_out_at ? fmtDT(r.check_out_at) : <Badge tone={r.missed || r.gym_date < todayStr() ? 'bad' : 'warn'}>{r.missed || r.gym_date < todayStr() ? 'missed' : 'inside'}</Badge>) }]} /></>)}</Async></Panel>
    </Page>
  );
}
