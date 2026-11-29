import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase, q, niceError } from '../../lib/supabase';
import { Modal, useToast } from '../../components/ui.jsx';
import { useTenant } from '../../contexts/TenantContext.jsx';

// ── shared building blocks for the FORGE HQ pages ──

// Server-side pagination. build(from, to) must return a Supabase query selected with { count: 'exact' }.
export function usePaged(build, deps = [], pageSize = 20) {
  const [page, setPage] = useState(0);
  const [st, set] = useState({ rows: [], total: 0, loading: true, error: null });
  const [n, setN] = useState(0);
  useEffect(() => { setPage(0); }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let live = true;
    set((s) => ({ ...s, loading: true }));
    build(page * pageSize, page * pageSize + pageSize - 1).then(({ data, count, error }) => {
      if (!live) return;
      if (error) set({ rows: [], total: 0, loading: false, error: niceError(error) }); else set({ rows: data || [], total: count ?? 0, loading: false, error: null });
    });
    return () => { live = false; };
  }, [...deps, page, n]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ...st, page, setPage, pageSize, reload: () => setN((x) => x + 1) };
}

export function Pager({ p }) {
  const pages = Math.max(1, Math.ceil(p.total / p.pageSize));
  if (p.total <= p.pageSize) return <div className="mut" style={{ padding: '8px 0' }}>{p.total} {p.total === 1 ? 'record' : 'records'}</div>;
  return (
    <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', padding: '10px 0' }}>
      <span className="mut">{p.page * p.pageSize + 1}–{Math.min(p.total, (p.page + 1) * p.pageSize)} of {p.total}</span>
      <span className="row"><button className="btn sm" disabled={p.page === 0} onClick={() => p.setPage(p.page - 1)}>Previous</button>
        <span className="mut" style={{ padding: '0 8px' }}>Page {p.page + 1} of {pages}</span>
        <button className="btn sm" disabled={p.page + 1 >= pages} onClick={() => p.setPage(p.page + 1)}>Next</button></span>
    </div>
  );
}

// PostgREST filter strings must not contain the characters that separate filters.
export const safeTerm = (s) => String(s || '').trim().replace(/[%,()*\\]/g, ' ').slice(0, 60);

// Calls an RPC, shows success or the friendly error, then runs onDone. Returns the data, or undefined on failure.
export function useRpc() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const call = useCallback(async (fn, args, ok, onDone) => {
    setBusy(true);
    try { const data = await q(supabase.rpc(fn, args)); if (ok) toast(ok); if (onDone) await onDone(data); return data ?? true; }
    catch (e) { toast(niceError(e)); return undefined; }
    finally { setBusy(false); }
  }, [toast]);
  return [call, busy];
}

// Confirmation for consequential actions. Optionally collects a reason (required by the database for most of them).
export function Confirm({ open, onClose, title, children, confirmLabel = 'Confirm', danger, reason, reasonLabel = 'Reason', onConfirm, busy, disabled }) {
  const [r, setR] = useState('');
  useEffect(() => { if (open) setR(''); }, [open]);
  if (!open) return null;
  const need = reason === 'required';
  return (
    <Modal open onClose={onClose} title={title}>
      {children}
      {reason && <label style={{ marginTop: 12 }}>{reasonLabel}{need ? ' (required)' : ''}<textarea rows="2" value={r} onChange={(e) => setR(e.target.value)} /></label>}
      <div className="row" style={{ marginTop: 16, justifyContent: 'flex-end' }}>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className={'btn ' + (danger ? 'danger' : 'p')} disabled={busy || disabled || (need && !r.trim())} onClick={() => onConfirm(r.trim())}>{busy ? 'Working…' : confirmLabel}</button>
      </div>
    </Modal>
  );
}

// Hides a whole page when the signed-in staff role has no read access to the area (the database refuses the data anyway).
export function Area({ area, children }) {
  const t = useTenant();
  if (!t.canPlatform(area)) return <div className="pg"><div className="box">Your platform role does not include access to this area.</div></div>;
  return children;
}
export const useCanWrite = (area) => useTenant().canPlatform(area, true);

export const GymLink = ({ id, name }) => (id ? <Link to={`/hq/gyms/${id}`}>{name || 'Open gym'}</Link> : <span>{name || '—'}</span>);
export const slugKey = (s) => String(s || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 38);
export const csvDate = (v) => (v ? String(v).slice(0, 10) : '');
