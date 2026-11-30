import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye, EyeOff, MoreHorizontal } from 'lucide-react';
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
export const Kpi = ({ label, value, sub, to, onClick }) => {
  const inner = (
    <>
      <b>{value ?? '—'}</b>
      <small>{label}</small>
      {sub && <em>{sub}</em>}
    </>
  );
  if (to) {
    return (
      <Link to={to} className="kpi interactive" style={{ textDecoration: 'none' }}>
        {inner}
      </Link>
    );
  }
  if (onClick) {
    return (
      <div
        role="button"
        tabIndex={0}
        onClick={onClick}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onClick()}
        className="kpi interactive"
      >
        {inner}
      </div>
    );
  }
  return <div className="kpi">{inner}</div>;
};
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

export function ActionMenu({ items }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return;
    const handleClick = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    const handleKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const activeItems = (items || []).filter(Boolean);
  if (!activeItems.length) return null;

  return (
    <div className="action-menu-wrap" ref={ref} style={{ position: 'relative', display: 'inline-block' }}>
      <button
        type="button"
        className="action-menu-btn"
        aria-label="Actions menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(!open);
        }}
      >
        <MoreHorizontal size={18} />
      </button>
      {open && (
        <div className="action-menu-dropdown card" role="menu">
          {activeItems.map((item, idx) => (
            <button
              key={idx}
              type="button"
              className={`action-menu-item ${item.danger ? 'danger' : ''}`}
              role="menuitem"
              onClick={(e) => {
                e.stopPropagation();
                setOpen(false);
                item.onClick && item.onClick();
              }}
            >
              {item.icon && <span className="action-menu-icon">{item.icon}</span>}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function AdminSuccessModal({ data, onClose }) {
  const [copiedAll, setCopiedAll] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedPass, setCopiedPass] = useState(false);

  if (!data) return null;

  const copyText = (txt, setFn) => {
    navigator.clipboard.writeText(txt);
    setFn(true);
    setTimeout(() => setFn(false), 2000);
  };

  const allCreds = `ZENTRO FITNESS - Admin Credentials
Name: ${data.full_name}
Email: ${data.email}
Gym: ${data.gym_name || 'Assigned Gym'}
Role: Gym Administrator
Initial Password: ${data.default_password || 'Password123!'}
7-Character Invitation Code: ${data.invite_code}

Instructions:
1. Go to ${window.location.origin}/app/#/login
2. Sign in with the email and initial password.
3. Enter the 7-character invitation code to activate your account.
4. Set your permanent password.`;

  return (
    <Modal open={true} onClose={onClose} title="Admin Created Successfully">
      <div className="admin-success-modal">
        <div className="success-badge-row">
          <span className="badge ok">Ready for Activation</span>
          <span className="mut" style={{ fontSize: '0.8rem' }}>14-Day Code Validity</span>
        </div>

        <p className="mut" style={{ fontSize: '0.88rem', margin: '8px 0 16px' }}>
          The administrator account has been created for <b>{data.gym_name || 'your gym'}</b>. Share the credentials below with the admin.
        </p>

        <div className="creds-card">
          <div className="creds-grid">
            <div className="cred-field">
              <span className="cred-label">Admin Name</span>
              <span className="cred-value">{data.full_name}</span>
            </div>
            <div className="cred-field">
              <span className="cred-label">Login Email</span>
              <span className="cred-value">{data.email}</span>
            </div>
            <div className="cred-field">
              <span className="cred-label">Assigned Role</span>
              <span className="cred-value">Gym Administrator</span>
            </div>
            <div className="cred-field">
              <span className="cred-label">Assigned Gym</span>
              <span className="cred-value">{data.gym_name || 'Assigned Gym'}</span>
            </div>
          </div>

          <div className="cred-highlight-box">
            <div className="highlight-item">
              <span className="cred-label">Initial Password</span>
              <div className="row" style={{ alignItems: 'center', gap: 8, marginTop: 4 }}>
                <code className="cred-code">{data.default_password || 'Password123!'}</code>
                <button
                  type="button"
                  className="btn sm"
                  style={{ minHeight: 30, padding: '0 8px', fontSize: '0.72rem' }}
                  onClick={() => copyText(data.default_password || 'Password123!', setCopiedPass)}
                >
                  {copiedPass ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>

            <div className="highlight-item">
              <span className="cred-label">7-Character Invitation Code</span>
              <div className="row" style={{ alignItems: 'center', gap: 8, marginTop: 4 }}>
                <span className="invite-digits" style={{ letterSpacing: '0.12em', color: 'var(--acc)' }}>{data.invite_code}</span>
                <button
                  type="button"
                  className="btn sm"
                  style={{ minHeight: 30, padding: '0 8px', fontSize: '0.72rem' }}
                  onClick={() => copyText(data.invite_code, setCopiedCode)}
                >
                  {copiedCode ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="next-steps-box">
          <b style={{ fontSize: '0.85rem' }}>Next Steps for the Admin:</b>
          <ol style={{ margin: '6px 0 0', paddingLeft: 20, fontSize: '0.82rem', color: 'var(--mut)', lineHeight: 1.6 }}>
            <li>Sign in using the email and initial password at <code>{window.location.origin}/app/#/login</code>.</li>
            <li>Enter the 7-character invitation code to complete account activation.</li>
            <li>The system will immediately grant Gym Administrator permissions and route to the dashboard.</li>
          </ol>
        </div>

        <div className="row" style={{ marginTop: 20, justifyContent: 'space-between', gap: 10 }}>
          <button
            type="button"
            className="btn"
            onClick={() => copyText(allCreds, setCopiedAll)}
          >
            {copiedAll ? '✓ Credentials Copied' : 'Copy All Credentials'}
          </button>
          <button type="button" className="btn p" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function GymSuccessModal({ data, onClose }) {
  const [copiedAll, setCopiedAll] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  if (!data) return null;

  const setupUrl = `${window.location.origin}/app/#/gym-setup`;
  const code = data.invite_code || '';
  const ownerEmail = data.email || data.owner_email || 'Owner Email';

  const copyText = (txt, setFn) => {
    navigator.clipboard.writeText(txt);
    setFn(true);
    setTimeout(() => setFn(false), 2000);
  };

  const allInstructions = `ZENTRO FITNESS - Gym Setup & Activation Instructions
Gym: ${data.name}
Status: Registered (${data.status === 'trial' ? '14-Day Free Trial' : 'Active Plan'})
Owner Email: ${ownerEmail}

7-Character Invitation Code: ${code}
Setup Portal: ${setupUrl}

Next Steps:
1. Open the setup portal: ${setupUrl}
2. Sign in with ${ownerEmail}.
3. Open "I have an invite code" and enter the 7-character code: ${code}
4. Your gym management dashboard will be activated immediately!`;

  return (
    <Modal open={true} onClose={onClose} title="Gym Successfully Registered">
      <div className="admin-success-modal gym-success-modal">
        {/* Section 1 - Gym Details */}
        <div className="gym-modal-sec" style={{ borderBottom: '1px solid var(--line)', paddingBottom: 12, marginBottom: 14 }}>
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <span style={{ fontSize: '0.8rem', textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--mut)', fontWeight: 600 }}>1. Gym Details</span>
            <span className="badge ok">{data.status === 'trial' ? '14-Day Free Trial' : 'Active'}</span>
          </div>
          <div className="creds-grid" style={{ marginBottom: 0, paddingBottom: 0 }}>
            <div className="cred-field">
              <span className="cred-label">Gym Name</span>
              <span className="cred-value" style={{ fontWeight: 600, color: 'var(--fg)' }}>{data.name}</span>
            </div>
            <div className="cred-field">
              <span className="cred-label">Owner Email</span>
              <span className="cred-value">{ownerEmail}</span>
            </div>
          </div>
        </div>

        {/* Section 2 - Owner Setup */}
        <div className="gym-modal-sec" style={{ borderBottom: '1px solid var(--line)', paddingBottom: 14, marginBottom: 14 }}>
          <div style={{ fontSize: '0.8rem', textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--mut)', fontWeight: 600, marginBottom: 6 }}>
            2. Owner Setup & 7-Character Code
          </div>
          <p className="mut" style={{ fontSize: '0.85rem', margin: '0 0 10px' }}>
            Provide this 7-character code to the gym owner to complete their account setup:
          </p>
          <div className="row" style={{ alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div style={{
              fontFamily: 'monospace',
              fontSize: '1.6rem',
              fontWeight: 800,
              letterSpacing: '0.15em',
              background: 'var(--bg3)',
              color: 'var(--acc)',
              padding: '6px 16px',
              borderRadius: 6,
              border: '1px solid var(--line-light)'
            }}>
              {code}
            </div>
            <button
              type="button"
              className="btn sm"
              style={{ minHeight: 34 }}
              onClick={() => copyText(code, setCopiedCode)}
            >
              {copiedCode ? 'Copied Code!' : 'Copy Code'}
            </button>
            <button
              type="button"
              className="btn sm ghost"
              style={{ minHeight: 34 }}
              onClick={() => copyText(setupUrl, setCopiedLink)}
            >
              {copiedLink ? 'Copied Link!' : 'Copy Setup Link'}
            </button>
          </div>
        </div>

        {/* Section 3 - Next Steps */}
        <div className="gym-modal-sec" style={{ marginBottom: 10 }}>
          <div style={{ fontSize: '0.8rem', textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--mut)', fontWeight: 600, marginBottom: 6 }}>
            3. Next Steps & Account Activation
          </div>
          <ol style={{ fontSize: '0.84rem', paddingLeft: 18, margin: 0, color: 'var(--mut)', lineHeight: 1.6 }}>
            <li>Send the 7-character invitation code and setup link to <b>{ownerEmail}</b>.</li>
            <li>The owner visits <code>{setupUrl}</code>, selects <b>I have an invite code</b>, and submits <b>{code}</b>.</li>
            <li>The system binds the gym to their account and immediately redirects them into their Gym Admin Dashboard.</li>
          </ol>
        </div>

        {/* Action Controls */}
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginTop: 14, borderTop: '1px solid var(--line)', paddingTop: 14 }}>
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => copyText(allInstructions, setCopiedAll)}
          >
            {copiedAll ? 'Copied All Instructions!' : 'Copy All Instructions'}
          </button>
          <button
            type="button"
            className="btn p sm"
            onClick={onClose}
          >
            Done
          </button>
        </div>
      </div>
    </Modal>
  );
}
