import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { daysAgoStr, todayStr } from '../lib/util';

const T = createContext(() => {});
export const useToast = () => useContext(T);
export function ToastProvider({ children }) {
  const [m, setM] = useState('');
  const t = useRef();
  const show = useCallback((x) => { setM(String(x)); clearTimeout(t.current); t.current = setTimeout(() => setM(''), 4000); }, []);
  useEffect(() => { const h = (e) => show(e.detail); window.addEventListener('forge:toast', h); return () => window.removeEventListener('forge:toast', h); }, [show]);
  return (<T.Provider value={show}>{children}<div id="toast" className={m ? 'on' : ''} role="status" aria-live="polite">{m}</div></T.Provider>);
}

export function useAsync(fn, deps = []) {
  const [s, set] = useState({ data: null, loading: true, error: null });
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    set((x) => ({ ...x, loading: true }));
    Promise.resolve().then(fn).then((data) => live && set({ data, loading: false, error: null }), (e) => live && set({ data: null, loading: false, error: e.message || String(e) }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return { ...s, reload: () => setN((x) => x + 1) };
}

export const Spinner = () => <div className="mut" style={{ padding: 24 }}>Loading…</div>;
export function Async({ state, children, empty }) {
  if (state.loading && state.data == null) return <Spinner />;
  if (state.error) return <div className="box">{state.error}</div>;
  if (empty && Array.isArray(state.data) && !state.data.length) return <div className="mut empty">{empty}</div>;
  return children(state.data);
}
export const Page = ({ eyebrow, title, actions, children }) => (
  <div className="pg"><div className="pghead"><div>{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h2>{title}</h2></div><div className="row">{actions}</div></div>{children}</div>
);
export const Panel = ({ title, right, children }) => (
  <div className="card panel">{(title || right) && <div className="ph"><h3>{title}</h3>{right}</div>}{children}</div>
);
export const Kpi = ({ label, value, sub }) => (<div className="kpi"><b>{value ?? '—'}</b><small>{label}</small>{sub && <em>{sub}</em>}</div>);
export const Badge = ({ children, tone }) => <span className={'badge ' + (tone || '')}>{children}</span>;
export const Progress = ({ value, max }) => <div className="bar" aria-label="progress"><i style={{ width: Math.min(100, max ? (value / max) * 100 : 0) + '%' }} /></div>;

export function Modal({ open, onClose, title, children, wide }) {
  useEffect(() => {
    if (!open) return undefined;
    const f = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="ov on" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mod" role="dialog" aria-modal="true" aria-label={title} style={{ maxWidth: wide ? 920 : 560 }}>
        <button className="x" onClick={onClose} aria-label="Close">×</button>
        <h3 style={{ marginBottom: 16 }}>{title}</h3>{children}
      </div>
    </div>
  );
}
export function Table({ cols, rows, empty = 'Nothing here yet.', rowKey = 'id' }) {
  if (!rows?.length) return <div className="mut empty">{empty}</div>;
  return (
    <div className="tbl"><table><thead><tr>{cols.map((c) => <th key={c.label}>{c.label}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={r[rowKey] ?? i}>{cols.map((c) => <td key={c.label}>{c.render ? c.render(r) : (r[c.key] ?? '—')}</td>)}</tr>)}</tbody></table></div>
  );
}
export const Tabs = ({ tabs, value, onChange }) => (
  <div className="chips" role="tablist">{tabs.map(([k, l]) => <button key={k} role="tab" className="chip" aria-pressed={value === k} onClick={() => onChange(k)}>{l}</button>)}</div>
);
export const defaultRange = (d = 30) => ({ days: d, from: daysAgoStr(d), to: todayStr() });
export function RangePicker({ value, onChange }) {
  const [custom, setCustom] = useState(false);
  return (
    <div className="row" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
      {[[7, '7 days'], [30, '30 days'], [90, '3 months'], [182, '6 months']].map(([d, l]) => (
        <button key={d} className="chip" aria-pressed={!custom && value.days === d} onClick={() => { setCustom(false); onChange(defaultRange(d)); }}>{l}</button>))}
      <button className="chip" aria-pressed={custom} onClick={() => setCustom(true)}>Custom</button>
      {custom && (<><input type="date" aria-label="From" value={value.from} max={value.to} onChange={(e) => onChange({ ...value, days: null, from: e.target.value })} style={{ width: 'auto' }} />
        <input type="date" aria-label="To" value={value.to} min={value.from} onChange={(e) => onChange({ ...value, days: null, to: e.target.value })} style={{ width: 'auto' }} /></>)}
    </div>
  );
}
export const Disclaimer = ({ children }) => <p className="legend">{children}</p>;

// Dropdown with an "Add new…" entry that reveals an inline input (used for categories etc.).
export function SelectAdd({ value, onChange, options, onAdd, addLabel = 'Add new…', placeholder = 'Choose…', required }) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const commit = async () => {
    const n = name.trim(); if (!n || busy) return;
    setBusy(true);
    try { const v = await onAdd(n); onChange(v ?? n); setAdding(false); setName(''); } finally { setBusy(false); }
  };
  if (adding) {
    return (
      <span className="row" style={{ flexWrap: 'nowrap' }}>
        <input autoFocus value={name} placeholder={addLabel} onChange={(e) => setName(e.target.value)} aria-label={addLabel}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } if (e.key === 'Escape') setAdding(false); }} />
        <button type="button" className="btn p sm" disabled={busy} onClick={commit}>Add</button>
        <button type="button" className="btn sm" onClick={() => setAdding(false)}>Cancel</button>
      </span>
    );
  }
  const opts = value && !options.some((o) => String(o[0]) === String(value)) ? [...options, [value, value]] : options;
  return (
    <select required={required} value={value ?? ''} onChange={(e) => (e.target.value === '__add__' ? setAdding(true) : onChange(e.target.value))}>
      <option value="">{placeholder}</option>
      {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      {onAdd && <option value="__add__">＋ {addLabel}</option>}
    </select>
  );
}

export function PasswordInput({ label, value, onChange, autoComplete, required = true, minLength = 8, error }) {
  const [show, setShow] = useState(false);
  return (
    <label>{label}
      <span style={{ position: 'relative', display: 'block' }}>
        <input type={show ? 'text' : 'password'} value={value} onChange={onChange} autoComplete={autoComplete} required={required} minLength={minLength} aria-invalid={!!error} style={{ paddingRight: 46 }} />
        <button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'} style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: 44, background: 'none', border: 0, color: 'var(--mut)' }}>{show ? <EyeOff size={16} /> : <Eye size={16} />}</button>
      </span>
      {error && <span className="err">{error}</span>}
    </label>
  );
}
