import { useState } from 'react';
import { supabase, q, niceError } from '../../lib/supabase';
import { Async, Badge, Kpi, Modal, Page, Panel, RangePicker, Table, defaultRange, useAsync, useToast } from '../../components/ui.jsx';
import { downloadCsv } from '../../lib/exports';
import { fmtDT, isoFromLocal, toLocalInput, todayStr } from '../../lib/util';
import { Feature } from '../../components/Gate.jsx';

export default function AdminAttendance() {
  const toast = useToast();
  const [range, setRange] = useState(defaultRange(7)); const [trainer, setTrainer] = useState(''); const [search, setSearch] = useState(''); const [fix, setFix] = useState(null);
  const trainers = useAsync(() => q(supabase.from('trainer_directory').select('id,full_name')), []);
  const st = useAsync(() => q(supabase.from('attendance_records').select('*,client:profiles!attendance_records_client_id_fkey(full_name),trainer:profiles!attendance_records_trainer_id_fkey(full_name)').gte('gym_date', range.from).lte('gym_date', range.to).order('check_in_at', { ascending: false }).limit(1000)), [range.from, range.to]);
  const save = async (e) => { e.preventDefault(); try { await q(supabase.rpc('correct_attendance', { p_id: fix.id, p_in: isoFromLocal(fix.inn), p_out: isoFromLocal(fix.out), p_reason: fix.reason })); toast('Corrected and logged'); setFix(null); st.reload(); } catch (err) { toast(niceError(err)); } };
  return (
    <Page eyebrow="Admin" title="Attendance" actions={<RangePicker value={range} onChange={setRange} />}>
      <Async state={st}>{(all) => {
        const rows = all.filter((r) => (!trainer || r.trainer_id === trainer) && (!search || r.client?.full_name.toLowerCase().includes(search.toLowerCase())));
        const missed = rows.filter((r) => !r.check_out_at && r.gym_date < todayStr());
        const cols = [{ label: 'Date', key: 'gym_date' }, { label: 'Client', value: (r) => r.client?.full_name }, { label: 'Trainer', value: (r) => r.trainer?.full_name }, { label: 'Check-in', value: (r) => fmtDT(r.check_in_at) }, { label: 'Check-out', value: (r) => (r.check_out_at ? fmtDT(r.check_out_at) : 'MISSING') }, { label: 'Correction', value: (r) => r.correction_reason || '' }];
        return (<>
          <div className="kpis"><Kpi label="Sessions" value={rows.length} /><Kpi label="Unique clients" value={new Set(rows.map((r) => r.client_id)).size} /><Kpi label="Missed check-outs" value={missed.length} /><Kpi label="Inside now" value={rows.filter((r) => !r.check_out_at && r.gym_date === todayStr()).length} /></div>
          <Panel title="Records" right={<div className="filter-bar"><input placeholder="Search client…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ minWidth: 180 }} aria-label="Client" />
            <Async state={trainers}>{(t) => <select value={trainer} onChange={(e) => setTrainer(e.target.value)} style={{ minWidth: 150 }} aria-label="Trainer"><option value="">All trainers</option>{t.map((x) => <option key={x.id} value={x.id}>{x.full_name}</option>)}</select>}</Async>
            <Feature f="reports.csv_export"><button className="btn sm" onClick={() => downloadCsv(`attendance-${range.from}-${range.to}`, rows, cols)}>CSV</button></Feature></div>}>
            <Table rows={rows} empty="No attendance in this period." cols={[{ label: 'Date', key: 'gym_date' }, { label: 'Client', render: (r) => r.client?.full_name }, { label: 'Trainer', render: (r) => r.trainer?.full_name }, { label: 'Check-in', render: (r) => fmtDT(r.check_in_at) },
              { label: 'Check-out', render: (r) => (r.check_out_at ? fmtDT(r.check_out_at) : <Badge tone={r.gym_date < todayStr() ? 'bad' : 'warn'}>{r.gym_date < todayStr() ? 'missed' : 'inside'}</Badge>) }, { label: 'Note', render: (r) => r.correction_reason || '' },
              { label: '', render: (r) => <button className="btn sm" onClick={() => setFix({ id: r.id, inn: toLocalInput(r.check_in_at), out: toLocalInput(r.check_out_at), reason: '' })}>Correct</button> }]} /></Panel></>);
      }}</Async>
      <Modal open={!!fix} onClose={() => setFix(null)} title="Correct attendance">{fix && <form onSubmit={save}><label>Check-in<input type="datetime-local" required value={fix.inn} onChange={(e) => setFix({ ...fix, inn: e.target.value })} /></label><label>Check-out (leave empty if still inside)<input type="datetime-local" value={fix.out} onChange={(e) => setFix({ ...fix, out: e.target.value })} /></label><label>Reason (required, kept in the audit log)<input required value={fix.reason} onChange={(e) => setFix({ ...fix, reason: e.target.value })} /></label><button className="btn p">Save correction</button></form>}</Modal>
    </Page>
  );
}
