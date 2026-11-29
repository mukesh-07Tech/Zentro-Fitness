import { useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase, q } from '../../lib/supabase';
import { Badge, Kpi, Modal, Page, Panel, Table, Tabs, useAsync, useToast } from '../../components/ui.jsx';
import { downloadCsv } from '../../lib/exports';
import { money } from '../../lib/entitlements';
import { fmtD, fmtDT } from '../../lib/util';
import { Area, Confirm, Pager, useCanWrite, usePaged, useRpc } from './hq.jsx';

const collected = (p) => p.verified && ['succeeded', 'partially_refunded', 'refunded'].includes(p.status);
const payLabel = (p) => (p.status === 'succeeded' && p.verified ? 'Collected' : p.status === 'succeeded' ? 'Unverified' : p.status.replace('_', ' '));

export default function HqBilling() {
  const [tab, setTab] = useState('payments'); const [pst, setPst] = useState(''); const [ist, setIst] = useState(''); const [gym, setGym] = useState('');
  const canWrite = useCanWrite('billing'); const [call, busy] = useRpc(); const toast = useToast();
  const [refund, setRefund] = useState(null); const [pay, setPay] = useState(null); const [voidI, setVoidI] = useState(null);
  const [offlinePay, setOfflinePay] = useState(null);
  const sum = useAsync(() => q(supabase.rpc('hq_billing_summary')), []);
  const gyms = useAsync(() => q(supabase.from('gyms').select('id,name').order('name')), []);
  const pays = usePaged((a, b) => { let x = supabase.from('saas_payments').select('*, gyms(name), saas_invoices(number)', { count: 'exact' }).order('created_at', { ascending: false }).range(a, b); if (pst === 'collected') x = x.eq('verified', true).in('status', ['succeeded', 'partially_refunded', 'refunded']); else if (pst) x = x.eq('status', pst); if (gym) x = x.eq('gym_id', gym); return x; }, [pst, gym]);
  const invs = usePaged((a, b) => { let x = supabase.from('saas_invoices').select('*, gyms(name)', { count: 'exact' }).order('issued_at', { ascending: false }).range(a, b); if (ist) x = x.eq('status', ist); if (gym) x = x.eq('gym_id', gym); return x; }, [ist, gym]);
  const refs = useAsync(() => q(supabase.from('saas_refunds').select('*, gyms(name)').order('created_at', { ascending: false }).limit(100)), []);
  const all = () => { sum.reload(); pays.reload(); invs.reload(); refs.reload(); };
  const exportPays = async () => {
    const r = await supabase.from('saas_payments').select('*, gyms(name), saas_invoices(number)').order('created_at', { ascending: false }).limit(5000);
    if (r.error) { toast(r.error.message); return; }
    downloadCsv('saas-payments', r.data.map((p) => ({ date: p.created_at?.slice(0, 10), gym: p.gyms?.name, invoice: p.saas_invoices?.number, amount: p.amount, refunded: p.refunded_amount, status: payLabel(p), method: p.method, reference: p.gateway_payment_id || '' })),
      [{ label: 'Date', key: 'date' }, { label: 'Gym', key: 'gym' }, { label: 'Invoice', key: 'invoice' }, { label: 'Amount', key: 'amount' }, { label: 'Refunded', key: 'refunded' }, { label: 'Status', key: 'status' }, { label: 'Method', key: 'method' }, { label: 'Reference', key: 'reference' }], { platform: true });
  };
  const s = sum.data;
  return (
    <Area area="billing"><Page eyebrow="ZENTRO HQ" title="Payments and revenue" actions={<span className="row">{canWrite && <button className="btn p sm" onClick={() => setOfflinePay({ gym_id: (gyms.data?.[0]?.id) || '', amount: '', method: 'bank_transfer', reference: 'OFFLINE-' + Date.now().toString().slice(-6), note: 'Offline payment' })}>Mark paid (Offline payment)</button>}<button className="btn sm" onClick={exportPays}>Export payments CSV</button></span>}>
      <p className="mut"><small>This is ZENTRO FITNESS subscription revenue only. It is separate from the payments each gym records from its own clients. Revenue counts only verified successful payments, net of refunds.</small></p>
      {s && <div className="kpis"><Kpi label="Collected this month" value={money(s.collected_month)} /><Kpi label="Collected all time" value={money(s.collected_total)} /><Kpi label="Outstanding invoices" value={money(s.outstanding)} sub={`${s.outstanding_count} open, ${s.overdue_count} overdue`} />
        <Kpi label="Refunds recorded" value={money(s.refunded_total)} /><Kpi label="Failed payments (30 days)" value={s.failed_30d} /><Kpi label="Awaiting verification" value={s.unverified_count} /></div>}
      <Tabs tabs={[['payments', 'Payments'], ['invoices', 'Invoices'], ['refunds', 'Refunds']]} value={tab} onChange={setTab} />
      <div className="row" style={{ margin: '10px 0', flexWrap: 'wrap' }}>
        <select value={gym} onChange={(e) => setGym(e.target.value)} aria-label="Gym"><option value="">All gyms</option>{(gyms.data || []).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
        {tab === 'payments' && <select value={pst} onChange={(e) => setPst(e.target.value)} aria-label="Payment status"><option value="">All payments</option><option value="collected">Collected (verified)</option><option value="pending">Pending</option><option value="failed">Failed</option><option value="refunded">Refunded</option><option value="partially_refunded">Partially refunded</option></select>}
        {tab === 'invoices' && <select value={ist} onChange={(e) => setIst(e.target.value)} aria-label="Invoice status"><option value="">All invoices</option>{['open', 'paid', 'void', 'draft', 'uncollectible'].map((x) => <option key={x}>{x}</option>)}</select>}
      </div>
      {tab === 'payments' && <Panel><Table rows={pays.rows} empty={pays.loading ? 'Loading…' : 'No payments.'} cols={[{ label: 'Date', render: (p) => fmtDT(p.created_at) }, { label: 'Gym', render: (p) => <Link to={`/hq/gyms/${p.gym_id}`}>{p.gyms?.name}</Link> }, { label: 'Invoice', render: (p) => p.saas_invoices?.number || '—' },
        { label: 'Amount', render: (p) => money(p.amount, p.currency) }, { label: 'Refunded', render: (p) => (p.refunded_amount > 0 ? money(p.refunded_amount) : '—') }, { label: 'Status', render: (p) => <Badge tone={collected(p) ? 'ok' : p.status === 'failed' ? 'bad' : 'warn'}>{payLabel(p)}</Badge> },
        { label: 'Method', render: (p) => p.method }, { label: 'Reference', render: (p) => p.gateway_payment_id || p.gateway_order_id || (p.failure_reason ? `Failed: ${p.failure_reason}` : '—') },
        { label: '', render: (p) => canWrite && p.verified && ['succeeded', 'partially_refunded'].includes(p.status) && Number(p.amount) > Number(p.refunded_amount) && <button className="btn sm" onClick={() => setRefund({ p, amount: Number(p.amount) - Number(p.refunded_amount) })}>Refund</button> }]} /><Pager p={pays} /></Panel>}
      {tab === 'invoices' && <Panel><Table rows={invs.rows} empty={invs.loading ? 'Loading…' : 'No invoices.'} cols={[{ label: 'Number', key: 'number' }, { label: 'Gym', render: (i) => <Link to={`/hq/gyms/${i.gym_id}`}>{i.gyms?.name}</Link> }, { label: 'Type', key: 'kind' },
        { label: 'Subtotal', render: (i) => money(i.subtotal, i.currency) }, { label: 'Discount', render: (i) => (i.discount > 0 ? money(i.discount) : '—') }, { label: 'Tax', render: (i) => money(i.tax) }, { label: 'Total', render: (i) => <b>{money(i.total, i.currency)}</b> },
        { label: 'Status', render: (i) => <Badge tone={i.status === 'paid' ? 'ok' : i.status === 'open' ? 'warn' : ''}>{i.status}</Badge> }, { label: 'Due', render: (i) => fmtD(i.due_on) },
        { label: '', render: (i) => canWrite && i.status === 'open' && <span className="row"><button className="btn sm p" onClick={() => setPay({ i, amount: i.total, method: 'cash', reference: 'OFFLINE-' + Date.now().toString().slice(-6) })}>Mark paid</button><button className="btn sm" onClick={() => setPay({ i, amount: i.total, method: 'bank_transfer', reference: '' })}>Record payment</button><button className="btn sm danger" onClick={() => setVoidI(i)}>Void</button></span> }]} /><Pager p={invs} /></Panel>}
      {tab === 'refunds' && <Panel><Table rows={refs.data || []} empty={refs.loading ? 'Loading…' : 'No refunds recorded.'} cols={[{ label: 'Date', render: (r) => fmtDT(r.created_at) }, { label: 'Gym', render: (r) => r.gyms?.name }, { label: 'Amount', render: (r) => money(r.amount) }, { label: 'Reason', key: 'reason' }, { label: 'Status', key: 'status' }]} />
        <p className="mut"><small>A refund here is a RECORD that money was returned. Send the actual refund through your payment gateway or bank; this system does not move money.</small></p></Panel>}
      <Modal open={!!refund} onClose={() => setRefund(null)} title="Record a refund">
        {refund && <Refund refund={refund} setRefund={setRefund} busy={busy} onSubmit={(reason) => call('hq_refund_payment', { p_payment: refund.p.id, p_amount: Number(refund.amount), p_reason: reason }, 'Refund recorded', () => { setRefund(null); all(); })} />}
      </Modal>
      <Modal open={!!offlinePay} onClose={() => setOfflinePay(null)} title="Mark offline payment for Gym">
        {offlinePay && (<form onSubmit={(e) => {
          e.preventDefault();
          call('hq_record_offline_gym_payment', {
            p_gym: offlinePay.gym_id,
            p_amount: Number(offlinePay.amount),
            p_method: offlinePay.method,
            p_reference: offlinePay.reference,
            p_note: offlinePay.note || null
          }, 'Offline payment marked successfully', () => { setOfflinePay(null); all(); });
        }}>
          <div className="fgrid">
            <label className="wide">Select Gym<select required value={offlinePay.gym_id} onChange={(e) => setOfflinePay({ ...offlinePay, gym_id: e.target.value })}>
              <option value="">Select a gym…</option>
              {(gyms.data || []).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select></label>
            <label>Amount received (₹)<input required type="number" min="1" step="0.01" value={offlinePay.amount} onChange={(e) => setOfflinePay({ ...offlinePay, amount: e.target.value })} placeholder="e.g. 4999" /></label>
            <label>Method<select value={offlinePay.method} onChange={(e) => setOfflinePay({ ...offlinePay, method: e.target.value })}>
              <option value="cash">Cash</option>
              <option value="bank_transfer">Bank transfer / NEFT / IMPS</option>
              <option value="upi">UPI / QR</option>
              <option value="other">Other offline</option>
            </select></label>
            <label className="wide">Reference / Receipt / Notes<input required value={offlinePay.reference} onChange={(e) => setOfflinePay({ ...offlinePay, reference: e.target.value })} placeholder="Receipt #, Cheque #, or Offline ref" /></label>
            <label className="wide">Note (optional)<input value={offlinePay.note} onChange={(e) => setOfflinePay({ ...offlinePay, note: e.target.value })} placeholder="e.g. Received in cash at office" /></label>
          </div>
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 14 }}>
            <button type="button" className="btn" onClick={() => setOfflinePay(null)}>Cancel</button>
            <button className="btn p" disabled={busy || !offlinePay.gym_id || !Number(offlinePay.amount) || !offlinePay.reference.trim()}>{busy ? 'Processing…' : 'Mark paid & activate/renew'}</button>
          </div>
        </form>)}
      </Modal>
      <Modal open={!!pay} onClose={() => setPay(null)} title={pay ? `Record payment for ${pay.i.number}` : ''}>
        {pay && (<><div className="fgrid"><label>Amount received<input type="number" min="0" step="0.01" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></label>
          <label>Method<select value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option><option value="upi">UPI</option><option value="other">Other</option></select></label>
          <label className="wide">Reference (required)<input value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} /></label></div>
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}><button className="btn" onClick={() => setPay(null)}>Cancel</button><button className="btn p" disabled={busy || !pay.reference.trim() || !Number(pay.amount)}
            onClick={() => call('hq_record_payment', { p_invoice: pay.i.id, p_amount: Number(pay.amount), p_method: pay.method, p_reference: pay.reference, p_note: null }, 'Payment recorded', () => { setPay(null); all(); })}>Mark paid</button></div></>)}
      </Modal>
      <Confirm open={!!voidI} onClose={() => setVoidI(null)} title={`Void ${voidI?.number}?`} danger reason="required" busy={busy} confirmLabel="Void invoice" onConfirm={(r) => call('hq_void_invoice', { p_invoice: voidI.id, p_reason: r }, 'Invoice voided', () => { setVoidI(null); all(); })}><p className="mut">A voided invoice cannot be paid.</p></Confirm>
    </Page></Area>
  );
}
function Refund({ refund, setRefund, onSubmit, busy }) {
  const [r, setR] = useState(''); const max = Number(refund.p.amount) - Number(refund.p.refunded_amount);
  return (<><p className="mut">Payment of {money(refund.p.amount)}; refundable balance {money(max)}.</p>
    <label>Refund amount<input type="number" min="0.01" max={max} step="0.01" value={refund.amount} onChange={(e) => setRefund({ ...refund, amount: e.target.value })} /></label>
    <label>Reason (required)<textarea rows="2" value={r} onChange={(e) => setR(e.target.value)} /></label>
    <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}><button className="btn" onClick={() => setRefund(null)}>Cancel</button><button className="btn danger" disabled={busy || !r.trim() || !(Number(refund.amount) > 0 && Number(refund.amount) <= max)} onClick={() => onSubmit(r.trim())}>Record refund</button></div></>);
}
