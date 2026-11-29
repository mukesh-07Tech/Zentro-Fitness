import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Tabs } from './ui.jsx';
import { TZ, fmtT, ymd } from '../lib/util';

const lymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const itemDay = (it) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(it.start));

// load(from: Date, to: Date, view) => Promise<[{id,start,end?,title,kind,raw?}]>
export default function Calendar({ load, onItem, onSlot, reloadKey = 0 }) {
  const [view, setView] = useState('month');
  const [cur, setCur] = useState(new Date());
  const [items, setItems] = useState([]);
  const [err, setErr] = useState('');

  const days = useMemo(() => {
    const d = new Date(cur); d.setHours(0, 0, 0, 0);
    if (view === 'day') return [d];
    const mk = (s, n) => Array.from({ length: n }, (_, i) => { const x = new Date(s); x.setDate(s.getDate() + i); return x; });
    if (view === 'week') { const s = new Date(d); s.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return mk(s, 7); }
    const f = new Date(d.getFullYear(), d.getMonth(), 1); const s = new Date(f); s.setDate(1 - ((f.getDay() + 6) % 7)); return mk(s, 42);
  }, [view, cur]);

  useEffect(() => {
    let live = true; const to = new Date(days.at(-1)); to.setDate(to.getDate() + 1);
    load(days[0], to, view).then((r) => { if (live) { setItems(r); setErr(''); } }).catch((e) => live && setErr(e.message));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days, reloadKey]);

  const step = (n) => { const d = new Date(cur); if (view === 'month') d.setMonth(d.getMonth() + n); else d.setDate(d.getDate() + n * (view === 'week' ? 7 : 1)); setCur(d); };
  const by = useMemo(() => { const m = {}; items.forEach((i) => { (m[itemDay(i)] ||= []).push(i); }); Object.values(m).forEach((a) => a.sort((x, y) => new Date(x.start) - new Date(y.start))); return m; }, [items]);
  const title = view === 'month' ? cur.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }) : `${days[0].toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}${days.length > 1 ? ' – ' + days.at(-1).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : ', ' + days[0].getFullYear()}`;
  const today = ymd(new Date());
  const max = view === 'month' ? 3 : 50;

  return (
    <div className="pg">
      <div className="pghead"><Tabs value={view} onChange={setView} tabs={[['month', 'Month'], ['week', 'Week'], ['day', 'Day']]} />
        <div className="row" style={{ alignItems: 'center' }}><button className="btn sm" onClick={() => step(-1)} aria-label="Previous"><ChevronLeft size={14} /></button><b style={{ minWidth: 170, textAlign: 'center' }}>{title}</b><button className="btn sm" onClick={() => step(1)} aria-label="Next"><ChevronRight size={14} /></button><button className="btn sm" onClick={() => setCur(new Date())}>Today</button></div></div>
      {err && <div className="box">{err}</div>}
      <div className={'cal ' + (view === 'week' ? 'week' : view === 'day' ? 'dayv' : '')}>
        {view !== 'day' && ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div className="dh" key={d}>{d}</div>)}
        {days.map((d) => {
          const k = lymd(d); const list = by[k] || [];
          return (
            <div key={k} className={'day' + (view === 'month' && d.getMonth() !== cur.getMonth() ? ' off' : '') + (k === today ? ' today' : '')} role="button" tabIndex={0}
              onClick={() => onSlot && onSlot(d)} onKeyDown={(e) => e.key === 'Enter' && onSlot && onSlot(d)}>
              <b>{view === 'day' ? d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }) : d.getDate()}</b>
              {list.slice(0, max).map((it) => (
                <div key={it.id} className={'cev ' + (it.kind || '')} title={it.title} onClick={(e) => { e.stopPropagation(); onItem && onItem(it); }}>{it.allDay ? '' : fmtT(it.start) + ' '}{it.title}</div>))}
              {list.length > max && <small className="mut">+{list.length - max} more</small>}
            </div>);
        })}
      </div>
      <p className="legend">Click a day to add something, or an entry to open it.</p>
    </div>
  );
}
