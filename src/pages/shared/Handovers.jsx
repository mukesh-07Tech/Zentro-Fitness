import { useState } from 'react';
import { supabase, q, niceError } from '../../lib/supabase';
import { Async, Badge, Modal, Page, Panel, Table, useAsync, useToast } from '../../components/ui.jsx';
import { fmtDT, signedMap, todayStr, daysAgoStr, upload } from '../../lib/util';
import { loadRecord } from '../../lib/records';

const REQUIRED = [['client_summary', 'Client profile summary'], ['workout_history', 'Previous workout plans and completed history'], ['current_performance', 'Current performance'], ['nutrition', 'Nutrition plan and food restrictions'], ['limitations', 'Current limitations'], ['recommendations', 'Recommendations']];
const OPTIONAL = [['membership', 'Membership plan'], ['goals', 'Fitness goals'], ['weight_progression', 'Weight progression and body measurements'], ['water_sleep', 'Water targets and sleep summary'], ['attendance_history', 'Attendance history'], ['injury_info', 'Injury information (only what the client has consented to share)'], ['observations', 'Trainer observations'], ['pending_goals', 'Pending goals']];
const ALL = [...REQUIRED, ...OPTIONAL];

async function prefill(clientId) {
  const r = await loadRecord(clientId, daysAgoStr(90), todayStr());
  const [med, tgt, plans, wplans] = await Promise.all([
    q(supabase.from('client_medical').select('injury_info,consent_trainer_access').eq('client_id', clientId).maybeSingle()),
    q(supabase.from('water_targets').select('target_ml,sleep_target_min,step_goal').eq('client_id', clientId).maybeSingle()),
    q(supabase.from('meal_plans').select('id,name').eq('client_id', clientId).order('valid_from', { ascending: false }).limit(1)),
    q(supabase.from('workout_plans').select('name,start_date,end_date,status').eq('client_id', clientId).order('created_at', { ascending: false }).limit(10)),
  ]);
  const s = r.prog.summary; const last = r.prog.measures.at(-1);
  return {
    client_summary: `${r.profile?.full_name}, age ${r.cp?.age ?? 'n/a'}, level ${r.cp?.experience_level || 'n/a'}.`,
    membership: r.membership ? `${r.membership.plan?.name}, ${r.membership.starts_on} to ${r.membership.ends_on} (${r.membership.status})` : 'No membership on record',
    goals: r.cp?.fitness_goal || '',
    workout_history: `Plans: ${wplans.map((p) => `${p.name} (${p.status})`).join('; ') || 'none'}. Exercises completed in the last 90 days: ${s.exercisesDone}.`,
    weight_progression: `${s.firstWeight != null ? `Weight ${s.firstWeight} → ${s.lastWeight} kg over 90 days.` : 'No weight entries.'}${last ? ` Latest measurements (cm): waist ${last.waist ?? '-'}, chest ${last.chest ?? '-'}, arms ${last.arms ?? '-'}, thighs ${last.thighs ?? '-'}.` : ''}`,
    nutrition: plans[0] ? `Current meal plan: ${plans[0].name}${r.prog.assigned ? ` (${r.prog.assigned.kcal} kcal, ${r.prog.assigned.protein} g protein per day)` : ''}. Food restrictions: ` : 'No meal plan. Food restrictions: ',
    water_sleep: `Water target ${tgt?.target_ml ?? 'not set'} ml. Recommended sleep ${tgt?.sleep_target_min ? tgt.sleep_target_min / 60 + ' h' : 'not set'}. Average recorded sleep ${s.avgSleep ?? 'n/a'} h.`,
    attendance_history: `${s.attendedDays} attended days of ${s.days} (${s.attendancePct}%), ${s.missedCheckouts} missed check-outs.`,
    injury_info: med?.consent_trainer_access ? med.injury_info || '' : 'Client has not consented to share health information.',
    current_performance: '', limitations: '', recommendations: '', observations: '', pending_goals: '',
  };
}

function ReportForm({ row, onClose, onDone }) {
  const toast = useToast(); const [f, setF] = useState({}); const [files, setFiles] = useState([]); const [busy, setBusy] = useState(false);
  const fill = async () => { setBusy(true); try { setF({ ...(await prefill(row.client_id)), ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)) }); } catch (e) { toast(niceError(e)); } setBusy(false); };
  const submit = async (e) => {
    e.preventDefault(); setBusy(true);
    try {
      const attachments = []; for (const file of files) { if (file.size > 10485760) throw new Error(`${file.name} is over 10 MB`); attachments.push(await upload('handover-files', file, row.new_assignment_id)); }
      await q(supabase.rpc('submit_handover', { p_new_assignment: row.new_assignment_id, p_report: { ...f, attachments } }));
      toast('Handover report submitted'); onDone(); onClose();
    } catch (err) { toast(niceError(err)); }
    setBusy(false);
  };
  return (
    <Modal open onClose={onClose} title={`Handover report: ${row.client_name}`}>
      <form onSubmit={submit}>
        <button type="button" className="btn sm" disabled={busy} onClick={fill}>Prefill from recorded data</button>
        {ALL.map(([k, l]) => <label key={k}>{l}{REQUIRED.some((r) => r[0] === k) && ' *'}<textarea rows="3" required={REQUIRED.some((r) => r[0] === k)} value={f[k] || ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>)}
        <label>Attachments (PDF/JPG/PNG, max 10 MB each)<input type="file" multiple accept="application/pdf,image/jpeg,image/png" onChange={(e) => setFiles([...e.target.files])} /></label>
        <button className="btn p" disabled={busy}>Submit report</button>
      </form>
    </Modal>
  );
}
function ReportView({ row, onClose }) {
  const st = useAsync(async () => {
    const r = await q(supabase.from('trainer_handover_reports').select('*').eq('new_assignment_id', row.new_assignment_id).maybeSingle());
    const urls = await signedMap('handover-files', r?.report?.attachments || []); return { r, urls };
  }, [row.new_assignment_id]);
  return (
    <Modal open onClose={onClose} title={`Handover: ${row.client_name}`}>
      <Async state={st}>{({ r, urls }) => !r ? <p className="mut">No report has been submitted yet.</p> : (<div className="pg">
        {r.override_reason && <div className="box">Admin override: {r.override_reason}</div>}
        {ALL.map(([k, l]) => r.report[k] ? <div key={k}><b>{l}</b><p className="mut" style={{ whiteSpace: 'pre-wrap' }}>{r.report[k]}</p></div> : null)}
        {(r.report.attachments || []).map((p) => urls[p] && <a key={p} href={urls[p]} target="_blank" rel="noreferrer">Attachment: {p.split('/').pop()}</a>)}</div>)}</Async>
    </Modal>
  );
}

export default function Handovers({ admin }) {
  const toast = useToast(); const st = useAsync(() => q(supabase.rpc('my_handovers')), []);
  const [form, setForm] = useState(null); const [view, setView] = useState(null); const [ov, setOv] = useState(null); const [reason, setReason] = useState('');
  const state = (h) => (h.acknowledged_at ? ['Completed', 'ok'] : h.report_submitted_at ? ['Awaiting acknowledgement', 'warn'] : ['Awaiting report', 'bad']);
  const ack = async (h) => { try { await q(supabase.rpc('acknowledge_handover', { p_new_assignment: h.new_assignment_id })); toast('Acknowledged. You can now train this client.'); st.reload(); } catch (e) { toast(niceError(e)); } };
  const override = async () => { try { await q(supabase.rpc('admin_override_handover', { p_new_assignment: ov.new_assignment_id, p_reason: reason })); toast('Override recorded in the audit log'); setOv(null); setReason(''); st.reload(); } catch (e) { toast(niceError(e)); } };
  return (
    <Page eyebrow="Trainer transfers" title="Handover reports">
      <p className="legend">When a client changes trainer, the previous trainer must submit a handover report and the new trainer must acknowledge it. Until then the new trainer cannot assign workouts or meal plans, add notes or schedule sessions. This is enforced by the database.</p>
      <Panel><Async state={st} empty="No trainer transfers.">{(rows) => (
        <Table rowKey="new_assignment_id" rows={rows} cols={[{ label: 'Client', key: 'client_name' }, { label: 'From', key: 'from_name' }, { label: 'To', key: 'to_name' }, { label: 'Status', render: (h) => <Badge tone={state(h)[1]}>{state(h)[0]}</Badge> }, { label: 'Submitted', render: (h) => fmtDT(h.report_submitted_at) },
          { label: 'Actions', render: (h) => (<div className="row">
            {h.direction === 'outgoing' && !h.acknowledged_at && !admin && <button className="btn p sm" onClick={() => setForm(h)}>{h.report_submitted_at ? 'Edit report' : 'Write report'}</button>}
            {h.report_submitted_at && <button className="btn sm" onClick={() => setView(h)}>View</button>}
            {h.direction === 'incoming' && h.report_submitted_at && !h.acknowledged_at && <button className="btn p sm" onClick={() => ack(h)}>Acknowledge</button>}
            {admin && !h.acknowledged_at && <button className="btn danger sm" onClick={() => setOv(h)}>Override</button>}</div>) }]} />)}</Async></Panel>
      {form && <ReportForm row={form} onClose={() => setForm(null)} onDone={st.reload} />}{view && <ReportView row={view} onClose={() => setView(null)} />}
      <Modal open={!!ov} onClose={() => setOv(null)} title="Exceptional handover override"><p className="mut">This activates the new trainer without a completed report. A reason is required and the action is audited.</p>
        <textarea rows="3" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason" /><button className="btn danger" disabled={!reason.trim()} onClick={override}>Override handover</button></Modal>
    </Page>
  );
}
