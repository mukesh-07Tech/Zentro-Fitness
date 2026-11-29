import { Check, Minus } from 'lucide-react';
import { limitLabel, money } from '../lib/entitlements';

// Data-driven plan comparison. Used by the public pricing page, the gym's Subscription page and FORGE HQ.
// plans: [{id,key,name,description,monthly_price,annual_price,trial_days,is_recommended,support_level,features:[key],limits:{res:{limit,unlimited}},addons:[{name,monthly_price}]}]
// features: [{key,name,category}], resources: [{key,name,unit}]. Scrolls sideways on narrow screens; the first column stays in view.
export default function PlanComparison({ plans, features, resources, cycle = 'monthly', currency = 'INR', currentKey, onSelect, selectLabel = 'Choose plan' }) {
  if (!plans?.length) return <div className="mut empty">No plans are available.</div>;
  const cats = [...new Set(features.map((f) => f.category))];
  const price = (p) => (cycle === 'annual' ? p.annual_price : p.monthly_price);
  const stick = { position: 'sticky', left: 0, background: 'var(--bg2)', zIndex: 1, minWidth: 190 };
  return (
    <div className="tbl" role="region" aria-label="Plan comparison" tabIndex={0}>
      <table>
        <thead>
          <tr><th style={stick}>Plan</th>{plans.map((p) => (
            <th key={p.id} style={{ minWidth: 160, textAlign: 'left' }}>{p.name}{p.is_recommended && <> <span className="badge ok">Recommended</span></>}{currentKey === p.key && <> <span className="badge">Current</span></>}</th>))}</tr>
          <tr><td style={stick}><b>Price per {cycle === 'annual' ? 'year' : 'month'}</b></td>{plans.map((p) => <td key={p.id}><b>{money(price(p), currency)}</b>{p.trial_days > 0 && <div className="mut"><small>{p.trial_days}-day trial</small></div>}</td>)}</tr>
          {onSelect && <tr><td style={stick} />{plans.map((p) => <td key={p.id}><button className="btn sm p" disabled={currentKey === p.key} onClick={() => onSelect(p)}>{currentKey === p.key ? 'Your plan' : selectLabel}</button></td>)}</tr>}
        </thead>
        <tbody>
          <tr><td style={stick}><b>Support</b></td>{plans.map((p) => <td key={p.id}>{p.support_level || '—'}</td>)}</tr>
          <tr><th colSpan={plans.length + 1} style={{ textAlign: 'left' }}>Usage limits</th></tr>
          {resources.map((r) => <tr key={r.key}><td style={stick}>{r.name}</td>{plans.map((p) => <td key={p.id}>{limitLabel(p.limits?.[r.key], r.unit)}</td>)}</tr>)}
          {cats.map((c) => (
            [<tr key={'h' + c}><th colSpan={plans.length + 1} style={{ textAlign: 'left' }}>{c}</th></tr>,
              ...features.filter((f) => f.category === c).map((f) => (
                <tr key={f.key}><td style={stick}>{f.name}</td>{plans.map((p) => {
                  const on = p.features?.includes(f.key);
                  return <td key={p.id}>{on ? <span aria-label="Included"><Check size={16} /></span> : <span className="mut" aria-label="Not included"><Minus size={16} /></span>}</td>;
                })}</tr>))]
          ))}
          <tr><th colSpan={plans.length + 1} style={{ textAlign: 'left' }}>Available add-ons</th></tr>
          <tr><td style={stick}>Add-ons</td>{plans.map((p) => <td key={p.id}>{p.addons?.length ? p.addons.map((a) => <div key={a.name}>{a.name} <span className="mut">{money(a.monthly_price, currency)}/mo</span></div>) : <span className="mut">None</span>}</td>)}</tr>
        </tbody>
      </table>
    </div>
  );
}
