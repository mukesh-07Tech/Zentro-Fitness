import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Pencil } from 'lucide-react';
import { supabase, q, niceError } from '../../lib/supabase';
import { ActionMenu, Async, Modal, Page, Panel, SelectAdd, Table, useAsync, useToast } from '../../components/ui.jsx';
import { toLocalInput, isoFromLocal, upload } from '../../lib/util';

// Generic admin CRUD over one table. fields: [{name,label,type,options,bucket,required,wide}]
export default function Crud({ table, title, eyebrow = 'Admin', select = '*', order = 'created_at', cols, fields, beforeSave, canDelete = false, intro }) {
  const toast = useToast();
  const st = useAsync(() => q(supabase.from(table).select(select).order(order, { ascending: false })), [table]);
  const [edit, setEdit] = useState(null); const [busy, setBusy] = useState(false); const [search, setSearch] = useState('');
  const rows = useMemo(() => (st.data || []).filter((r) => !search || JSON.stringify(r).toLowerCase().includes(search.toLowerCase())), [st.data, search]);
  const open = (r) => { const e = { ...(r || {}) }; fields.forEach((f) => { if (f.type === 'list') e[f.name] = (r?.[f.name] || []).join(', '); if (f.type === 'datetime') e[f.name] = toLocalInput(r?.[f.name]); if (f.type === 'bool' && !r) e[f.name] = f.default ?? false; }); setEdit(e); };
  const save = async (ev) => {
    ev.preventDefault(); setBusy(true);
    try {
      const payload = {};
      for (const f of fields) {
        let v = edit[f.name];
        if (f.type === 'file') { v = edit['__f_' + f.name] ? await upload(f.bucket, edit['__f_' + f.name], f.prefix || table) : edit[f.name]; }
        else if (f.type === 'number') v = v === '' || v == null ? null : Number(v);
        else if (f.type === 'list') v = String(v || '').split(',').map((x) => x.trim()).filter(Boolean);
        else if (f.type === 'datetime') v = isoFromLocal(v);
        else if (f.type === 'bool') v = !!v;
        else if (v === '') v = null;
        payload[f.name] = v;
      }
      const final = beforeSave ? await beforeSave(payload, !edit.id) : payload;
      const res = edit.id ? await supabase.from(table).update(final).eq('id', edit.id) : await supabase.from(table).insert(final);
      if (res.error) throw res.error;
      toast('Saved'); setEdit(null); st.reload();
    } catch (e) { toast(niceError(e)); }
    setBusy(false);
  };
  const del = async (r) => { if (!window.confirm('Delete this record?')) return; const { error } = await supabase.from(table).delete().eq('id', r.id); if (error) toast(niceError(error)); else st.reload(); };
  const [params, setParams] = useSearchParams();
  useEffect(() => { if (params.get('new')) { open(null); setParams({}, { replace: true }); } // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);
  const input = (f) => {
    const v = edit[f.name] ?? ''; const set = (x) => setEdit({ ...edit, [f.name]: x });
    if (f.type === 'textarea') return <textarea rows="3" required={f.required} value={v} onChange={(e) => set(e.target.value)} />;
    if (f.type === 'select' && f.addNew) return <SelectAdd required={f.required} value={v} onChange={set} options={f.options || []} onAdd={f.addNew} addLabel={f.addLabel || 'Add new…'} />;
    if (f.type === 'select') return <select required={f.required} value={v} onChange={(e) => set(e.target.value)}><option value="">Choose…</option>{(f.options || []).map(([val, l]) => <option key={val} value={val}>{l}</option>)}</select>;
    if (f.type === 'bool') return <span className="ck"><input type="checkbox" checked={!!edit[f.name]} onChange={(e) => set(e.target.checked)} />{f.hint || 'Yes'}</span>;
    if (f.type === 'file') return <input type="file" accept={f.accept} onChange={(e) => setEdit({ ...edit, ['__f_' + f.name]: e.target.files[0] })} />;
    const t = { number: 'number', date: 'date', datetime: 'datetime-local' }[f.type] || 'text';
    return <input type={t} step={f.type === 'number' ? 'any' : undefined} required={f.required} value={v} onChange={(e) => set(e.target.value)} />;
  };
  return (
    <Page eyebrow={eyebrow} title={title} actions={<div className="filter-bar"><input placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search" />{search && <button className="btn sm ghost" onClick={() => setSearch('')}>Clear</button>}<button className="btn p sm" onClick={() => open(null)}>Add new</button></div>}>
      {intro && <p className="legend">{intro}</p>}
      <Panel><Async state={st}>{() => <Table rows={rows} cols={[...cols, { label: '', render: (r) => (
        <div className="table-actions-cell">
          <button
            type="button"
            className="edit-icon-btn"
            title="Edit"
            aria-label="Edit"
            onClick={() => open(r)}
          >
            <Pencil size={13} />
            <span>Edit</span>
          </button>
          {canDelete && (
            <ActionMenu
              items={[
                { label: 'Delete', danger: true, onClick: () => del(r) }
              ]}
            />
          )}
        </div>
      ) }]} />}</Async></Panel>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit' : 'Add'}>
        {edit && <form onSubmit={save}><div className="fgrid">{fields.map((f) => <label key={f.name} className={f.wide || f.type === 'textarea' || f.type === 'list' ? 'wide' : ''}>{f.label}{f.required && ' *'}{input(f)}</label>)}</div><button className="btn p" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></form>}
      </Modal>
    </Page>
  );
}
