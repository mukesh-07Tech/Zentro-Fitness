import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { supabase, q, niceError } from '../../lib/supabase';
import { Async, Badge, Kpi, Modal, Page, Panel, RangePicker, Table, defaultRange, useAsync, useToast } from '../../components/ui.jsx';
import { downloadCsv } from '../../lib/exports';
import { fmtDT, isoFromLocal, toLocalInput, todayStr } from '../../lib/util';
import { Feature } from '../../components/Gate.jsx';

export default function AdminAttendance() {
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const initialFilter = sp.get('filter') || '';
  const initialTrainer = sp.get('trainer') || '';
  const initialSearch = sp.get('search') || '';

  const [range, setRange] = useState(defaultRange(initialFilter === 'present' ? 0 : 7));
  const [filter, setFilter] = useState(initialFilter);
  const [trainer, setTrainer] = useState(initialTrainer);
  const [search, setSearch] = useState(initialSearch);
  const [fix, setFix] = useState(null);

  const trainers = useAsync(() => q(supabase.from('trainer_directory').select('id,full_name')), []);
  const st = useAsync(
    () => q(supabase.from('attendance_records').select('*,client:profiles!attendance_records_client_id_fkey(full_name),trainer:profiles!attendance_records_trainer_id_fkey(full_name)').gte('gym_date', range.from).lte('gym_date', range.to).order('check_in_at', { ascending: false }).limit(1000)),
    [range.from, range.to]
  );

  const save = async (e) => {
    e.preventDefault();
    try {
      await q(supabase.rpc('correct_attendance', { p_id: fix.id, p_in: isoFromLocal(fix.inn), p_out: isoFromLocal(fix.out), p_reason: fix.reason }));
      toast('Corrected and logged');
      setFix(null);
      st.reload();
    } catch (err) {
      toast(niceError(err));
    }
  };

  const hasFilters = Boolean(filter || trainer || search);
  const resetFilters = () => {
    setFilter('');
    setTrainer('');
    setSearch('');
    setSp({});
  };

  return (
    <Page eyebrow="Admin" title="Attendance" actions={<RangePicker value={range} onChange={setRange} />}>
      <Async state={st}>{(all) => {
        const rows = all.filter((r) => {
          if (trainer && r.trainer_id !== trainer) return false;
          if (search && !(r.client?.full_name || '').toLowerCase().includes(search.toLowerCase())) return false;
          if (filter === 'present') return !r.check_out_at && r.gym_date === todayStr();
          if (filter === 'checked_out') return !!r.check_out_at;
          if (filter === 'missed') return !r.check_out_at && r.gym_date < todayStr();
          return true;
        });

        const missed = all.filter((r) => !r.check_out_at && r.gym_date < todayStr());
        const insideNow = all.filter((r) => !r.check_out_at && r.gym_date === todayStr()).length;
        const checkedOut = all.filter((r) => !!r.check_out_at).length;

        const cols = [
          { label: 'Date', key: 'gym_date' },
          { label: 'Client', value: (r) => r.client?.full_name },
          { label: 'Trainer', value: (r) => r.trainer?.full_name },
          { label: 'Check-in', value: (r) => fmtDT(r.check_in_at) },
          { label: 'Check-out', value: (r) => (r.check_out_at ? fmtDT(r.check_out_at) : 'MISSING') },
          { label: 'Correction', value: (r) => r.correction_reason || '' }
        ];

        return (
          <>
            <div className="kpis">
              <Kpi label="Sessions" value={rows.length} onClick={() => setFilter('')} />
              <Kpi label="Inside now" value={insideNow} onClick={() => setFilter(filter === 'present' ? '' : 'present')} />
              <Kpi label="Checked out" value={checkedOut} onClick={() => setFilter(filter === 'checked_out' ? '' : 'checked_out')} />
              <Kpi label="Missed check-outs" value={missed.length} onClick={() => setFilter(filter === 'missed' ? '' : 'missed')} />
            </div>

            <Panel
              title="Attendance Records"
              right={
                <div className="filter-bar">
                  <input
                    placeholder="Search client name…"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    style={{ minWidth: 170 }}
                    aria-label="Client search"
                  />
                  <select
                    value={filter}
                    onChange={(e) => {
                      setFilter(e.target.value);
                      setSp(e.target.value ? { filter: e.target.value } : {});
                    }}
                    style={{ minWidth: 140 }}
                    aria-label="Status filter"
                  >
                    <option value="">All statuses</option>
                    <option value="present">Inside now</option>
                    <option value="checked_out">Checked out</option>
                    <option value="missed">Missed check-out</option>
                  </select>
                  <Async state={trainers}>
                    {(t) => (
                      <select
                        value={trainer}
                        onChange={(e) => setTrainer(e.target.value)}
                        style={{ minWidth: 150 }}
                        aria-label="Trainer filter"
                      >
                        <option value="">All trainers</option>
                        {t.map((x) => <option key={x.id} value={x.id}>{x.full_name}</option>)}
                      </select>
                    )}
                  </Async>
                  {hasFilters && <button type="button" className="btn sm" onClick={resetFilters}>Reset</button>}
                  <Feature f="reports.csv_export">
                    <button className="btn sm" onClick={() => downloadCsv(`attendance-${range.from}-${range.to}`, rows, cols)}>CSV</button>
                  </Feature>
                </div>
              }
            >
              <Table
                rows={rows}
                empty={hasFilters ? 'No attendance records match the selected filters.' : 'No attendance records in this period.'}
                cols={[
                  { label: 'Date', key: 'gym_date' },
                  { label: 'Client', render: (r) => r.client?.full_name || '—' },
                  { label: 'Trainer', render: (r) => r.trainer?.full_name || '—' },
                  { label: 'Check-in', render: (r) => fmtDT(r.check_in_at) },
                  {
                    label: 'Check-out',
                    render: (r) => (
                      r.check_out_at
                        ? fmtDT(r.check_out_at)
                        : <Badge tone={r.gym_date < todayStr() ? 'bad' : 'warn'}>{r.gym_date < todayStr() ? 'missed' : 'inside'}</Badge>
                    )
                  },
                  { label: 'Note', render: (r) => r.correction_reason || '—' },
                  {
                    label: '',
                    render: (r) => (
                      <button
                        className="btn sm"
                        onClick={() => setFix({ id: r.id, inn: toLocalInput(r.check_in_at), out: toLocalInput(r.check_out_at), reason: '' })}
                      >
                        Correct
                      </button>
                    )
                  }
                ]}
              />
            </Panel>
          </>
        );
      }}</Async>

      <Modal open={!!fix} onClose={() => setFix(null)} title="Correct attendance">
        {fix && (
          <form onSubmit={save}>
            <label>Check-in<input type="datetime-local" required value={fix.inn} onChange={(e) => setFix({ ...fix, inn: e.target.value })} /></label>
            <label>Check-out (leave empty if still inside)<input type="datetime-local" value={fix.out} onChange={(e) => setFix({ ...fix, out: e.target.value })} /></label>
            <label>Reason (required, logged in audit)<input required value={fix.reason} onChange={(e) => setFix({ ...fix, reason: e.target.value })} /></label>
            <div className="row" style={{ justifyContent: 'flex-end', marginTop: 14 }}>
              <button type="button" className="btn" onClick={() => setFix(null)}>Cancel</button>
              <button type="submit" className="btn p">Save Correction</button>
            </div>
          </form>
        )}
      </Modal>
    </Page>
  );
}
