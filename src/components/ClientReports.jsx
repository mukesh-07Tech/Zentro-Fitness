import { useState } from 'react';
import { supabase, q, niceError } from '../lib/supabase';
import { Async, Badge, Panel, RangePicker, Table, defaultRange, useAsync, useToast } from './ui.jsx';
import { downloadCsv, downloadPdf } from '../lib/exports';
import { downloadRecordPdf } from '../lib/records';
import { fmtD, fmtDT, todayStr } from '../lib/util';
import { Feature } from './Gate.jsx';

const dailyRows = (d) => [
  { k: 'Sessions', v: (d.sessions || []).map((s) => `${fmtDT(s.in)} → ${s.out ? fmtDT(s.out) : 'no check-out'}`).join('; ') || 'No attendance' },
  { k: 'Exercises completed', v: d.exercises_completed }, { k: 'Calories consumed (kcal)', v: d.kcal_consumed }, { k: 'Protein consumed (g)', v: d.protein_g_consumed },
  { k: 'Water (ml)', v: d.water_ml }, { k: 'Sleep (min)', v: d.sleep_min ?? 'Not recorded' }, { k: 'Steps', v: d.steps ?? 'Not recorded' }, { k: 'Weight (kg)', v: d.weight_kg ?? 'Not recorded' },
];
const cols = [{ label: 'Metric', key: 'k' }, { label: 'Value', key: 'v' }];

// Daily reports plus the downloadable multi-month record. Works for a client (own), a trainer (assigned) or an admin.
export default function ClientReports({ clientId, name }) {
  const toast = useToast();
  const [date, setDate] = useState(todayStr());
  const [range, setRange] = useState(defaultRange(182));
  const [busy, setBusy] = useState(false);
  const list = useAsync(() => q(supabase.from('daily_reports').select('report_date,data').eq('client_id', clientId).order('report_date', { ascending: false }).limit(60)), [clientId]);
  const run = async () => {
    setBusy(true);
    try { await q(supabase.rpc('request_daily_report', { p_client: clientId, p_date: date })); toast('Report generated'); list.reload(); } catch (e) { toast(niceError(e)); }
    setBusy(false);
  };
  const pdf = (r) => downloadPdf(`daily-report-${r.report_date}`, 'Daily progress report', `${name || ''} · ${fmtD(r.report_date)}`, [{ title: 'Day summary', rows: dailyRows(r.data), cols }]);
  const csv = (r) => downloadCsv(`daily-report-${r.report_date}`, dailyRows(r.data), cols);
  return (
    <div className="pg">
      <Panel title="Daily report" right={<div className="row"><input type="date" value={date} max={todayStr()} onChange={(e) => setDate(e.target.value)} style={{ width: 'auto' }} /><button className="btn p sm" disabled={busy} onClick={run}>Generate / refresh</button></div>}>
        <p className="legend">Reports are also generated automatically each evening. Values come only from recorded data; meals count as consumed only when marked completed.</p>
        <Async state={list} empty="No daily reports yet. Generate one above.">{(rows) => (
          <Table rows={rows} rowKey="report_date" cols={[{ label: 'Date', render: (r) => fmtD(r.report_date) }, { label: 'Kcal', render: (r) => r.data.kcal_consumed }, { label: 'Water ml', render: (r) => r.data.water_ml }, { label: 'Steps', render: (r) => r.data.steps ?? '—' },
            { label: 'Exercises', render: (r) => r.data.exercises_completed }, { label: 'Download', render: (r) => <div className="row"><Feature f="reports.pdf_export"><button className="btn sm" onClick={() => pdf(r)}>PDF</button></Feature><Feature f="reports.csv_export"><button className="btn sm" onClick={() => csv(r)}>CSV</button></Feature></div> }]} />)}</Async>
      </Panel>
      <Panel title="Progress record" right={<Badge>Last 6 months by default</Badge>}>
        <RangePicker value={range} onChange={setRange} />
        <div className="row"><button className="btn p sm" disabled={busy} onClick={async () => { setBusy(true); try { await downloadRecordPdf(clientId, range.from, range.to); } catch (e) { toast(niceError(e)); } setBusy(false); }}>Download PDF record</button></div>
        <p className="legend">Includes attendance, workouts, weight, measurements, nutrition adherence, water, sleep, steps and trainer notes you are allowed to see.</p>
      </Panel>
    </div>
  );
}
