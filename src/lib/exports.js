import { toCsv } from './csv';
import { supabase, niceError } from './supabase';

function save(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
// Gym users: every export first asks the server (consume_report_export). The server checks the plan includes this export type and that the monthly export
// limit is not reached. FORGE HQ staff pass { platform: true } and are not counted against any gym.
async function allowExport(kind, platform) {
  if (platform) return true;
  const { error } = await supabase.rpc('consume_report_export', { p_kind: kind });
  if (!error) return true;
  window.dispatchEvent(new CustomEvent('forge:toast', { detail: /feature_unavailable/.test(error.message) ? 'This export is not included in your plan.' : niceError(error) }));
  return false;
}
export async function downloadCsv(name, rows, cols, opts = {}) {
  if (!(await allowExport('csv', opts.platform))) return false;
  save(new Blob([toCsv(rows, cols)], { type: 'text/csv;charset=utf-8' }), name.endsWith('.csv') ? name : name + '.csv');
  return true;
}

// sections: [{ title, rows, cols }]  (cols: [{label,key|value}])
export async function downloadPdf(name, title, subtitle, sections, opts = {}) {
  if (!(await allowExport('pdf', opts.platform))) return false;
  const { jsPDF } = await import('jspdf');
  const autoTable = (await import('jspdf-autotable')).default;
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  doc.setFontSize(18); doc.text('ZENTRO FITNESS', 40, 44);
  doc.setFontSize(13); doc.text(title, 40, 66);
  doc.setFontSize(9); doc.setTextColor(110); doc.text(subtitle || '', 40, 82); doc.setTextColor(0);
  let y = 100;
  for (const s of sections) {
    if (y > 740) { doc.addPage(); y = 40; }
    doc.setFontSize(11); doc.text(s.title, 40, y); y += 6;
    if (s.rows?.length) {
      autoTable(doc, {
        startY: y, margin: { left: 40, right: 40 }, styles: { fontSize: 8 }, headStyles: { fillColor: [17, 18, 16], textColor: [198, 255, 61] },
        head: [s.cols.map((c) => c.label)], body: s.rows.map((r) => s.cols.map((c) => { const v = typeof c.value === 'function' ? c.value(r) : r[c.key]; return v == null ? '' : String(v); })),
      });
      y = doc.lastAutoTable.finalY + 22;
    } else { doc.setFontSize(9); doc.setTextColor(120); doc.text('No records in this period.', 40, y + 12); doc.setTextColor(0); y += 34; }
  }
  doc.save(name.endsWith('.pdf') ? name : name + '.pdf');
  return true;
}
