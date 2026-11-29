import { supabase, q, niceError } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { Async, Badge, Disclaimer, Kpi, Page, Panel, Progress, useAsync, useToast } from '../../components/ui.jsx';
import { Chart } from '../../components/Charts.jsx';
import { MEALS, ZERO, sumNutrients } from '../../lib/nutrition';
import { fmtT, signedMap, todayStr } from '../../lib/util';

export default function MyDiet() {
  const { user } = useAuth(); const toast = useToast();
  const st = useAsync(async () => {
    const t = todayStr();
    const plans = await q(supabase.from('meal_plans').select('*').eq('client_id', user.id).lte('valid_from', t).order('valid_from', { ascending: false }).limit(1));
    if (!plans[0]) return null;
    const [items, nut, logs] = await Promise.all([q(supabase.from('meal_plan_items').select('*,food:food_items(name,image_path,is_verified)').eq('meal_plan_id', plans[0].id).order('meal_time')), q(supabase.from('meal_plan_item_nutrition').select('*').eq('meal_plan_id', plans[0].id)), q(supabase.from('meal_logs').select('*').eq('client_id', user.id).eq('logged_on', t))]);
    const imgs = await signedMap('food-images', items.map((i) => i.food?.image_path));
    return { plan: plans[0], items, nut: Object.fromEntries(nut.map((n) => [n.item_id, n])), logs: Object.fromEntries(logs.map((l) => [l.meal_plan_item_id, l])), imgs };
  }, [user.id]);
  const toggle = async (i, done) => { try { await q(supabase.from('meal_logs').upsert({ client_id: user.id, meal_plan_item_id: i.id, logged_on: todayStr(), completed: done }, { onConflict: 'meal_plan_item_id,client_id,logged_on' })); st.reload(); } catch (e) { toast(niceError(e)); } };
  return (
    <Page eyebrow="Client" title="My diet">
      <Disclaimer>Your trainer set this plan for general fitness. It is not medical or therapeutic advice. Foods marked "estimated" use unverified nutrition values.</Disclaimer>
      <Async state={st}>{(d) => {
        if (!d) return <div className="mut empty">Your trainer has not assigned a meal plan yet.</div>;
        const all = sumNutrients(d.items.map((i) => d.nut[i.id]).filter(Boolean).map((n) => ({ kcal: +n.kcal, protein_g: +n.protein_g, carbs_g: +n.carbs_g, fat_g: +n.fat_g, fibre_g: +n.fibre_g })));
        const got = sumNutrients(d.items.filter((i) => d.logs[i.id]?.completed).map((i) => d.nut[i.id]).filter(Boolean).map((n) => ({ kcal: +n.kcal, protein_g: +n.protein_g, carbs_g: +n.carbs_g, fat_g: +n.fat_g, fibre_g: +n.fibre_g })));
        const chart = [{ date: 'Calories', assigned: all.kcal, consumed: got.kcal }, { date: 'Protein', assigned: all.protein_g, consumed: got.protein_g }, { date: 'Carbs', assigned: all.carbs_g, consumed: got.carbs_g }, { date: 'Fat', assigned: all.fat_g, consumed: got.fat_g }];
        return (<>
          <Panel title={d.plan.name}><div className="kpis"><Kpi label="Calories" value={`${got.kcal} / ${all.kcal}`} /><Kpi label="Protein g" value={`${got.protein_g} / ${all.protein_g}`} /><Kpi label="Carbs g" value={`${got.carbs_g} / ${all.carbs_g}`} /><Kpi label="Fat g" value={`${got.fat_g} / ${all.fat_g}`} /><Kpi label="Fibre g" value={`${got.fibre_g} / ${all.fibre_g}`} /></div><Progress value={got.kcal} max={all.kcal} />{d.plan.notes && <p className="mut">{d.plan.notes}</p>}</Panel>
          <Panel title="Consumed vs assigned today"><Chart type="bar" x="date" data={chart} keys={[{ k: 'assigned', name: 'Assigned' }, { k: 'consumed', name: 'Consumed' }]} /></Panel>
          {MEALS.map(([k, label]) => { const its = d.items.filter((i) => i.meal_type === k); if (!its.length) return null; const mt = sumNutrients(its.map((i) => d.nut[i.id]).filter(Boolean).map((n) => ({ kcal: +n.kcal, protein_g: +n.protein_g, carbs_g: +n.carbs_g, fat_g: +n.fat_g, fibre_g: +n.fibre_g })));
            return (<Panel key={k} title={label} right={<span className="legend">{mt.kcal} kcal · P {mt.protein_g} · C {mt.carbs_g} · F {mt.fat_g}</span>}>{its.map((i) => { const n = d.nut[i.id]; const done = d.logs[i.id]?.completed; return (
              <div key={i.id} className="excard" style={{ cursor: 'default' }}>{d.imgs[i.food?.image_path] ? <img className="thumb" src={d.imgs[i.food.image_path]} alt={i.food.name} /> : <div className="thumb" />}
                <div><b>{i.food?.name}</b> {!i.food?.is_verified && <Badge tone="warn">estimated</Badge>}<br /><span className="mut">{i.serving_qty} {i.serving_unit} ({Math.round(i.quantity_g)} g){i.meal_time ? ' · ' + fmtT('1970-01-01T' + i.meal_time + '+05:30') : ''}</span><br /><span className="legend">{n?.kcal} kcal · P {n?.protein_g} · C {n?.carbs_g} · F {n?.fat_g}</span>{i.instructions && <p className="legend">{i.instructions}</p>}
                  <label className="ck"><input type="checkbox" checked={!!done} onChange={(e) => toggle(i, e.target.checked)} />Eaten</label></div></div>); })}</Panel>); })}</>);
      }}</Async>
    </Page>
  );
}
