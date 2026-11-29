import { useMemo, useState } from 'react';
import { supabase, q, niceError } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { Async, Badge, Disclaimer, Kpi, Modal, Page, Panel, Table, useAsync, useToast } from '../../components/ui.jsx';
import { MEALS, ZERO, gramsFor, nutrients, sumNutrients } from '../../lib/nutrition';
import { fmtD, todayStr } from '../../lib/util';

const EMPTY_FOOD = { name: '', category: '', kcal_per_100g: '', protein_g: '', carbs_g: '', fat_g: '', fibre_g: '', grams_per_serving: '', density_g_per_ml: '' };

export default function NutritionPlanner() {
  const { user } = useAuth(); const toast = useToast();
  const [client, setClient] = useState(''); const [plan, setPlan] = useState({ name: '', valid_from: todayStr(), valid_to: '', notes: '' }); const [items, setItems] = useState([]);
  const [row, setRow] = useState({ meal_type: 'breakfast', food_id: '', qty: '', unit: 'g', time: '', instructions: '' }); const [custom, setCustom] = useState(null); const [busy, setBusy] = useState(false);
  const base = useAsync(async () => ({
    asg: await q(supabase.from('trainer_assignments').select('status,client:profiles!trainer_assignments_client_id_fkey(id,full_name)').eq('trainer_id', user.id).in('status', ['active', 'transferring'])),
    foods: await q(supabase.from('food_items').select('*').order('name')),
  }), [user.id]);
  const existing = useAsync(() => (client ? q(supabase.from('meal_plans').select('*').eq('client_id', client).order('valid_from', { ascending: false })) : Promise.resolve([])), [client]);
  const foods = base.data?.foods || [];
  const food = foods.find((f) => f.id === row.food_id);

  // Live preview uses the same formula as the database view: per-100g value x grams / 100.
  const calc = (it) => { try { const g = gramsFor(it.food, it.qty, it.unit); return { ok: true, g, n: nutrients(it.food, g) }; } catch (e) { return { ok: false, error: e.message }; } };
  const calcs = useMemo(() => items.map(calc), [items]);
  const totals = useMemo(() => ({ day: sumNutrients(calcs.filter((c) => c.ok).map((c) => c.n)), by: MEALS.map(([k, l]) => ({ k, l, n: sumNutrients(calcs.filter((c, i) => c.ok && items[i].meal_type === k).map((c) => c.n)) })).filter((m) => m.n.kcal || items.some((i) => i.meal_type === m.k)) }), [calcs, items]);
  const chosen = base.data?.asg.find((a) => a.client?.id === client); const locked = chosen && chosen.status !== 'active';

  const add = (e) => { e.preventDefault(); const it = { ...row, food }; const c = calc(it); if (!c.ok) return toast(c.error); setItems([...items, it]); setRow({ ...row, food_id: '', qty: '', instructions: '' }); };
  const saveFood = async (e) => {
    e.preventDefault();
    try {
      const p = Object.fromEntries(Object.entries(custom).map(([k, v]) => [k, v === '' ? null : ['name', 'category'].includes(k) ? v : Number(v)]));
      const nf = await q(supabase.from('food_items').insert({ ...p, is_verified: false, created_by: user.id }).select('id').single()); toast('Custom food added (marked unverified) and selected'); setCustom(null); await base.reload(); setRow((r) => ({ ...r, food_id: nf.id }));
    } catch (err) { toast(niceError(err)); }
  };
  const save = async () => {
    if (!client || !plan.name || !items.length) return toast('Choose a client, name the plan and add foods.');
    setBusy(true);
    try {
      const p = await q(supabase.from('meal_plans').insert({ client_id: client, trainer_id: user.id, name: plan.name, valid_from: plan.valid_from, valid_to: plan.valid_to || null, notes: plan.notes || null }).select('id').single());
      await q(supabase.from('meal_plan_items').insert(items.map((i) => ({ meal_plan_id: p.id, meal_type: i.meal_type, food_id: i.food.id, serving_qty: Number(i.qty), serving_unit: i.unit, quantity_g: 1, meal_time: i.time || null, instructions: i.instructions || null }))));
      toast('Meal plan assigned. Totals are recalculated by the database.'); setItems([]); setPlan({ ...plan, name: '' }); existing.reload();
    } catch (e) { toast(niceError(e)); }
    setBusy(false);
  };

  return (
    <Page eyebrow="Trainer" title="Nutrition planner">
      <Disclaimer>Nutrition values come only from the food database (per 100 g). Foods marked "unverified" are custom entries and should be treated as estimates. This tool supports general fitness planning and is not medical or therapeutic advice.</Disclaimer>
      <Async state={base}>{(d) => (<>
        <Panel title="1. Client and plan"><div className="fgrid">
          <label>Client<select value={client} onChange={(e) => setClient(e.target.value)}><option value="">Choose…</option>{d.asg.map((a) => <option key={a.client?.id} value={a.client?.id}>{a.client?.full_name}{a.status !== 'active' ? ' (transferring)' : ''}</option>)}</select></label>
          <label>Plan name<input value={plan.name} onChange={(e) => setPlan({ ...plan, name: e.target.value })} /></label>
          <label>Valid from<input type="date" value={plan.valid_from} onChange={(e) => setPlan({ ...plan, valid_from: e.target.value })} /></label><label>Valid to<input type="date" value={plan.valid_to} onChange={(e) => setPlan({ ...plan, valid_to: e.target.value })} /></label>
          <label className="wide">Notes (food restrictions, preferences)<textarea rows="2" value={plan.notes} onChange={(e) => setPlan({ ...plan, notes: e.target.value })} /></label></div>
          {locked && <div className="box">This client is transferring out of your care. Only their new trainer can create meal plans, after the handover.</div>}</Panel>
        <Panel title="2. Add foods" right={<button className="btn sm" onClick={() => setCustom({ ...EMPTY_FOOD })}>Create custom food</button>}>
          <form onSubmit={add}><div className="fgrid">
            <label>Meal<select value={row.meal_type} onChange={(e) => setRow({ ...row, meal_type: e.target.value })}>{MEALS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <label>Food<select required value={row.food_id} onChange={(e) => (e.target.value === '__new__' ? setCustom({ ...EMPTY_FOOD }) : setRow({ ...row, food_id: e.target.value }))}><option value="">Choose…</option>{d.foods.map((f) => <option key={f.id} value={f.id}>{f.name}{f.is_verified ? '' : ' (unverified)'}</option>)}<option value="__new__">＋ Create new food…</option></select></label>
            <label>Quantity<input type="number" min="0" step="any" required value={row.qty} onChange={(e) => setRow({ ...row, qty: e.target.value })} /></label>
            <label>Unit<select value={row.unit} onChange={(e) => setRow({ ...row, unit: e.target.value })}><option value="g">grams</option><option value="ml">ml (needs density)</option><option value="serving">serving (needs serving weight)</option></select></label>
            <label>Meal time<input type="time" value={row.time} onChange={(e) => setRow({ ...row, time: e.target.value })} /></label><label>Instructions<input value={row.instructions} onChange={(e) => setRow({ ...row, instructions: e.target.value })} /></label></div>
            <button className="btn p" disabled={!d.foods.length}>Add to plan</button>{!d.foods.length && <p className="legend">The food database is empty. Add foods (or ask an admin) before building a plan.</p>}</form>
        </Panel>
        <Panel title="3. Plan and calculated totals" right={<button className="btn p" disabled={busy || locked} onClick={save}>{busy ? 'Saving…' : 'Assign meal plan'}</button>}>
          <div className="kpis"><Kpi label="Calories" value={totals.day.kcal} /><Kpi label="Protein g" value={totals.day.protein_g} /><Kpi label="Carbs g" value={totals.day.carbs_g} /><Kpi label="Fat g" value={totals.day.fat_g} /><Kpi label="Fibre g" value={totals.day.fibre_g} /></div>
          <Table rowKey="k" rows={items.map((i, n) => ({ ...i, k: n, c: calcs[n] }))} empty="No foods added yet." cols={[{ label: 'Meal', render: (i) => MEALS.find((m) => m[0] === i.meal_type)?.[1] }, { label: 'Food', render: (i) => <>{i.food.name} {i.food.is_verified ? <Badge tone="ok">verified</Badge> : <Badge tone="warn">estimated</Badge>}</> }, { label: 'Amount', render: (i) => `${i.qty} ${i.unit} (${Math.round(i.c.g)} g)` }, { label: 'kcal', render: (i) => i.c.n.kcal }, { label: 'P', render: (i) => i.c.n.protein_g }, { label: 'C', render: (i) => i.c.n.carbs_g }, { label: 'F', render: (i) => i.c.n.fat_g }, { label: 'Fibre', render: (i) => i.c.n.fibre_g }, { label: '', render: (i) => <button className="btn danger sm" onClick={() => setItems(items.filter((_, n) => n !== i.k))}>Remove</button> }]} />
          {totals.by.length > 0 && <Table rowKey="k" rows={totals.by.map((m) => ({ k: m.k, meal: m.l, ...m.n }))} cols={[{ label: 'Meal total', key: 'meal' }, { label: 'kcal', key: 'kcal' }, { label: 'Protein', key: 'protein_g' }, { label: 'Carbs', key: 'carbs_g' }, { label: 'Fat', key: 'fat_g' }, { label: 'Fibre', key: 'fibre_g' }]} />}
        </Panel>
        {client && <Panel title="Existing plans"><Async state={existing} empty="No plans yet.">{(rows) => <Table rows={rows} cols={[{ label: 'Plan', key: 'name' }, { label: 'Valid', render: (p) => `${fmtD(p.valid_from)} – ${p.valid_to ? fmtD(p.valid_to) : 'open'}` }]} />}</Async></Panel>}
        <Modal open={!!custom} onClose={() => setCustom(null)} title="Create custom food">{custom && <form onSubmit={saveFood}><p className="legend">Enter values per 100 g from the packaging or a trusted source. The food will be marked unverified until an admin verifies it.</p><div className="fgrid">
          {[['name', 'Name', 'text'], ['category', 'Category', 'text'], ['kcal_per_100g', 'Calories / 100 g', 'number'], ['protein_g', 'Protein g / 100 g', 'number'], ['carbs_g', 'Carbs g / 100 g', 'number'], ['fat_g', 'Fat g / 100 g', 'number'], ['fibre_g', 'Fibre g / 100 g', 'number'], ['grams_per_serving', 'Grams per serving (optional)', 'number'], ['density_g_per_ml', 'Density g/ml (optional)', 'number']].map(([k, l, t]) => <label key={k}>{l}<input type={t} step="any" min={t === 'number' ? 0 : undefined} required={!['category', 'grams_per_serving', 'density_g_per_ml'].includes(k)} value={custom[k]} onChange={(e) => setCustom({ ...custom, [k]: e.target.value })} /></label>)}</div><button className="btn p">Save food</button></form>}</Modal></>)}</Async>
    </Page>
  );
}
