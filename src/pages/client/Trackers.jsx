import { useState } from 'react';
import { supabase, q, niceError } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { Async, Kpi, Page, Panel, Progress, RangePicker, Table, defaultRange, useAsync, useToast } from '../../components/ui.jsx';
import { Chart } from '../../components/Charts.jsx';
import { byDay, fmtD, fmtDT, hrs, isoFromLocal, todayStr, ymd } from '../../lib/util';

const useTargets = (id) => useAsync(() => q(supabase.from('water_targets').select('*').eq('client_id', id).maybeSingle()), [id]);

export function Water() {
  const { user } = useAuth(); const toast = useToast(); const [range, setRange] = useState(defaultRange(30)); const [amt, setAmt] = useState('');
  const tg = useTargets(user.id);
  const st = useAsync(() => q(supabase.from('water_logs').select('*').eq('client_id', user.id).gte('logged_at', range.from + 'T00:00:00+05:30').lte('logged_at', range.to + 'T23:59:59+05:30').order('logged_at', { ascending: false })), [range.from, range.to]);
  const add = async (ml) => { const v = Number(ml); if (!(v > 0 && v <= 5000)) return toast('Enter 1 to 5000 ml'); try { await q(supabase.from('water_logs').insert({ client_id: user.id, amount_ml: v })); setAmt(''); st.reload(); } catch (e) { toast(niceError(e)); } };
  const del = async (id) => { await supabase.from('water_logs').delete().eq('id', id); st.reload(); };
  return (
    <Page eyebrow="Client" title="Water tracker" actions={<RangePicker value={range} onChange={setRange} />}>
      <Async state={st}>{(rows) => { const t = todayStr(); const today = rows.filter((r) => ymd(new Date(r.logged_at)) === t); const sum = today.reduce((a, r) => a + r.amount_ml, 0); const target = tg.data?.target_ml;
        const days = byDay(rows.map((r) => ({ d: ymd(new Date(r.logged_at)), ml: r.amount_ml })), 'd', (r) => r.ml).map((r) => ({ date: r.date, consumed: r.value, target: target ?? null }));
        return (<>
          <div className="g2"><Panel title="Today"><div className="kpis"><Kpi label="Consumed" value={sum + ' ml'} /><Kpi label="Target" value={target ? target + ' ml' : 'not set'} /></div><Progress value={sum} max={target || 0} />
            <div className="row">{[250, 500, 750].map((n) => <button key={n} className="btn sm" onClick={() => add(n)}>+{n} ml</button>)}<input type="number" min="1" max="5000" placeholder="Custom ml" value={amt} onChange={(e) => setAmt(e.target.value)} style={{ width: 130 }} aria-label="Custom amount" /><button className="btn p sm" onClick={() => add(amt)}>Add</button></div>
            {tg.data?.reminder_every_min && <p className="legend">Your trainer set a reminder about every {tg.data.reminder_every_min} minutes.</p>}</Panel>
            <Panel title="Daily history"><Chart type="bar" data={days} keys={[{ k: 'target', name: 'Target' }, { k: 'consumed', name: 'Consumed' }]} /></Panel></div>
          <Panel title="Entries"><Table rows={rows.slice(0, 100)} empty="No water logged in this period." cols={[{ label: 'When', render: (r) => fmtDT(r.logged_at) }, { label: 'Amount', render: (r) => r.amount_ml + ' ml' }, { label: '', render: (r) => <button className="btn danger sm" onClick={() => del(r.id)}>Delete</button> }]} /></Panel></>); }}</Async>
    </Page>
  );
}

export function Sleep() {
  const { user } = useAuth(); const toast = useToast(); const [range, setRange] = useState(defaultRange(30)); const [f, setF] = useState({ date: todayStr(), bed: '', wake: '' });
  const tg = useTargets(user.id);
  const st = useAsync(() => q(supabase.from('sleep_logs').select('*').eq('client_id', user.id).gte('sleep_date', range.from).lte('sleep_date', range.to).order('sleep_date', { ascending: false })), [range.from, range.to]);
  const save = async (e) => { e.preventDefault(); try { if (new Date(f.wake) <= new Date(f.bed)) throw new Error('Wake-up must be after bedtime'); await q(supabase.from('sleep_logs').upsert({ client_id: user.id, sleep_date: f.date, bedtime: isoFromLocal(f.bed), wake_time: isoFromLocal(f.wake) }, { onConflict: 'client_id,sleep_date' })); toast('Saved'); st.reload(); } catch (err) { toast(niceError(err)); } };
  return (
    <Page eyebrow="Client" title="Sleep tracker" actions={<RangePicker value={range} onChange={setRange} />}>
      <div className="g2"><Panel title="Log sleep"><form onSubmit={save}><label>Night of (date you woke up)<input type="date" required value={f.date} max={todayStr()} onChange={(e) => setF({ ...f, date: e.target.value })} /></label><div className="fgrid"><label>Bedtime<input type="datetime-local" required value={f.bed} onChange={(e) => setF({ ...f, bed: e.target.value })} /></label><label>Wake-up<input type="datetime-local" required value={f.wake} onChange={(e) => setF({ ...f, wake: e.target.value })} /></label></div><button className="btn p">Save</button></form>
        <p className="legend">Duration is calculated from your bedtime and wake-up time. {tg.data?.sleep_target_min ? `Your trainer recommends ${hrs(tg.data.sleep_target_min)}.` : ''}</p></Panel>
        <Panel title="Trend (hours)"><Async state={st}>{(rows) => { const asc = [...rows].reverse().map((r) => ({ date: r.sleep_date, hours: +(r.duration_min / 60).toFixed(1), target: tg.data?.sleep_target_min ? +(tg.data.sleep_target_min / 60).toFixed(1) : null })); const avg = rows.length ? rows.reduce((a, r) => a + r.duration_min, 0) / rows.length : null;
          return (<><Chart data={asc} keys={[{ k: 'hours', name: 'Slept' }, { k: 'target', name: 'Recommended' }]} /><p className="legend">Average: {avg != null ? hrs(avg) : '—'}</p></>); }}</Async></Panel></div>
      <Panel title="History"><Async state={st} empty="No sleep logged.">{(rows) => <Table rows={rows} cols={[{ label: 'Date', render: (r) => fmtD(r.sleep_date) }, { label: 'Bedtime', render: (r) => fmtDT(r.bedtime) }, { label: 'Wake-up', render: (r) => fmtDT(r.wake_time) }, { label: 'Duration', render: (r) => hrs(r.duration_min) }]} />}</Async></Panel>
    </Page>
  );
}

export function Steps() {
  const { user } = useAuth(); const toast = useToast(); const [range, setRange] = useState(defaultRange(30)); const [f, setF] = useState({ date: todayStr(), steps: '' });
  const tg = useTargets(user.id);
  const st = useAsync(() => q(supabase.from('step_logs').select('*').eq('client_id', user.id).gte('logged_on', range.from).lte('logged_on', range.to).order('logged_on')), [range.from, range.to]);
  const save = async (e) => { e.preventDefault(); try { await q(supabase.from('step_logs').upsert({ client_id: user.id, logged_on: f.date, steps: Number(f.steps), source: 'manual' }, { onConflict: 'client_id,logged_on' })); toast('Saved'); st.reload(); } catch (err) { toast(niceError(err)); } };
  const goal = tg.data?.step_goal;
  return (
    <Page eyebrow="Client" title="Step tracker" actions={<RangePicker value={range} onChange={setRange} />}>
      <p className="legend">Enter your daily steps manually from your phone or watch. Automatic syncing with Apple Health or Android Health Connect needs a native app and your permission, and is not part of this web app. Each entry stores its source so a future sync can be added.</p>
      <Async state={st}>{(rows) => { const last7 = rows.slice(-7); const avg7 = last7.length ? Math.round(last7.reduce((a, r) => a + r.steps, 0) / last7.length) : null; const todayRow = rows.find((r) => r.logged_on === todayStr());
        return (<>
          <div className="kpis"><Kpi label="Today" value={todayRow?.steps?.toLocaleString('en-IN') ?? '—'} sub={goal ? `goal ${goal.toLocaleString('en-IN')}` : 'no goal set'} /><Kpi label="7-day average" value={avg7?.toLocaleString('en-IN')} /></div>
          <div className="g2"><Panel title="Add steps"><form onSubmit={save}><label>Date<input type="date" value={f.date} max={todayStr()} onChange={(e) => setF({ ...f, date: e.target.value })} /></label><label>Steps<input type="number" min="0" max="200000" required value={f.steps} onChange={(e) => setF({ ...f, steps: e.target.value })} /></label><button className="btn p">Save</button></form></Panel>
            <Panel title="History"><Chart type="bar" data={rows.map((r) => ({ date: r.logged_on, steps: r.steps, goal: goal ?? null }))} keys={[{ k: 'steps', name: 'Steps' }, { k: 'goal', name: 'Goal' }]} /></Panel></div></>); }}</Async>
    </Page>
  );
}

export function Weight() {
  const { user } = useAuth(); const toast = useToast(); const [range, setRange] = useState(defaultRange(90)); const [w, setW] = useState({ date: todayStr(), weight_kg: '', height_cm: '', body_fat_pct: '' }); const [m, setM] = useState({ date: todayStr(), waist_cm: '', chest_cm: '', arms_cm: '', thighs_cm: '' });
  const st = useAsync(async () => ({ w: await q(supabase.from('weight_logs').select('*').eq('client_id', user.id).gte('logged_on', range.from).lte('logged_on', range.to).order('logged_on')), m: await q(supabase.from('body_measurements').select('*').eq('client_id', user.id).gte('logged_on', range.from).lte('logged_on', range.to).order('logged_on')) }), [range.from, range.to]);
  const n = (v) => (v === '' ? null : Number(v));
  const saveW = async (e) => { e.preventDefault(); try { await q(supabase.from('weight_logs').upsert({ client_id: user.id, logged_on: w.date, weight_kg: Number(w.weight_kg), height_cm: n(w.height_cm), body_fat_pct: n(w.body_fat_pct) }, { onConflict: 'client_id,logged_on' })); toast('Saved'); st.reload(); } catch (err) { toast(niceError(err)); } };
  const saveM = async (e) => { e.preventDefault(); try { await q(supabase.from('body_measurements').upsert({ client_id: user.id, logged_on: m.date, waist_cm: n(m.waist_cm), chest_cm: n(m.chest_cm), arms_cm: n(m.arms_cm), thighs_cm: n(m.thighs_cm) }, { onConflict: 'client_id,logged_on' })); toast('Saved'); st.reload(); } catch (err) { toast(niceError(err)); } };
  const bmi = w.weight_kg && w.height_cm ? (w.weight_kg / ((w.height_cm / 100) ** 2)).toFixed(1) : null;
  return (
    <Page eyebrow="Client" title="Weight & body measurements" actions={<RangePicker value={range} onChange={setRange} />}>
      <div className="g2">
        <Panel title="Log weight"><form onSubmit={saveW}><div className="fgrid"><label>Date<input type="date" value={w.date} max={todayStr()} onChange={(e) => setW({ ...w, date: e.target.value })} /></label><label>Weight (kg)<input type="number" step="0.1" min="20" max="400" required value={w.weight_kg} onChange={(e) => setW({ ...w, weight_kg: e.target.value })} /></label><label>Height (cm)<input type="number" step="0.1" min="80" max="250" value={w.height_cm} onChange={(e) => setW({ ...w, height_cm: e.target.value })} /></label><label>Body fat % (if measured)<input type="number" step="0.1" min="2" max="70" value={w.body_fat_pct} onChange={(e) => setW({ ...w, body_fat_pct: e.target.value })} /></label></div>{bmi && <p>BMI: <b>{bmi}</b> <span className="legend">(general estimate, not medical advice)</span></p>}<button className="btn p">Save</button></form></Panel>
        <Panel title="Log measurements (cm)"><form onSubmit={saveM}><div className="fgrid"><label>Date<input type="date" value={m.date} max={todayStr()} onChange={(e) => setM({ ...m, date: e.target.value })} /></label>{[['waist_cm', 'Waist'], ['chest_cm', 'Chest'], ['arms_cm', 'Arms'], ['thighs_cm', 'Thighs']].map(([k, l]) => <label key={k}>{l}<input type="number" step="0.1" min="0" value={m[k]} onChange={(e) => setM({ ...m, [k]: e.target.value })} /></label>)}</div><button className="btn p">Save</button></form></Panel>
      </div>
      <Async state={st}>{(d) => { let h = d.w.find((x) => x.height_cm)?.height_cm; const bmiS = d.w.map((x) => { h = x.height_cm || h; return h ? { date: x.logged_on, bmi: +(x.weight_kg / ((h / 100) ** 2)).toFixed(1) } : null; }).filter(Boolean);
        return (<div className="g2"><Panel title="Weight (kg)"><Chart data={d.w.map((x) => ({ date: x.logged_on, weight: x.weight_kg }))} keys={[{ k: 'weight', name: 'Weight' }]} /></Panel><Panel title="BMI"><Chart data={bmiS} keys={[{ k: 'bmi', name: 'BMI' }]} empty="Add a height to see BMI." /></Panel>
          <Panel title="Measurements"><Chart data={d.m.map((x) => ({ date: x.logged_on, waist: x.waist_cm, chest: x.chest_cm, arms: x.arms_cm, thighs: x.thighs_cm }))} keys={[{ k: 'waist', name: 'Waist' }, { k: 'chest', name: 'Chest' }, { k: 'arms', name: 'Arms' }, { k: 'thighs', name: 'Thighs' }]} /></Panel>
          <Panel title="Body fat %"><Chart data={d.w.filter((x) => x.body_fat_pct != null).map((x) => ({ date: x.logged_on, fat: x.body_fat_pct }))} keys={[{ k: 'fat', name: 'Body fat %' }]} empty="No body fat entries." /></Panel></div>); }}</Async>
    </Page>
  );
}
