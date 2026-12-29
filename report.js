// Builds a report from tickets, and turns it into a CSV or PDF file.
import { STAGES, ymd, fmt, stageOf, daysActive, daysSinceAdded, bizKey } from './logic.js?v=20261229194747';

const tally = (list, name) => {
  const m = new Map();
  for (const t of list) {
    const k = name(t), r = m.get(bizKey(k)) || { name: k, count: 0 };
    r.count++; m.set(bizKey(k), r);
  }
  return [...m.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
};

export function buildReport(tickets, { title, subtitle }) {
  const list = [...tickets].sort((a, b) => b.reachedOn.localeCompare(a.reachedOn) || b.createdAt - a.createdAt);
  const done = list.filter(t => t.completedOn);
  const avg = done.length ? done.reduce((n, t) => n + daysActive(t), 0) / done.length : null;
  return {
    title, subtitle, list,
    figures: [
      ['Tickets', list.length], ['Still open', list.filter(t => stageOf(t) !== 'closed').length],
      ['Follow-up done', list.filter(t => stageOf(t) === 'closed').length], ['Not resolved', list.filter(t => t.result === 'Not resolved').length],
      ['Average days to complete', avg === null ? 'None yet' : String(Math.round(avg * 10) / 10)]
    ],
    groups: [
      ['Type of support', tally(list, t => t.supportType)],
      ['Processor', tally(list, t => t.processor || 'Not sent yet')],
      ['Submitted by', tally(list, t => t.createdByName)]
    ]
  };
}

const COLUMNS = [
  ['Business', t => t.business], ['Owner', t => t.owner], ['Contact', t => t.contact], ['Support needed', t => t.supportType], ['Processor', t => t.processor],
  ['Status', t => STAGES[stageOf(t)]], ['Submitted by', t => t.createdByName], ['Date added', t => ymd(new Date(t.createdAt))], ['Date reached out', t => t.reachedOn],
  ['Date completed', t => t.completedOn], ['Date closed', t => t.closedOn], ['Days active', t => daysActive(t)], ['Days since added', t => daysSinceAdded(t)],
  ['Outcome', t => t.result], ['Outcome details', t => t.outcome], ['Notes', t => t.notes]
];
export function toCsv(report) {
  const cell = v => {
    let s = String(v ?? '');
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; // stops spreadsheets running typed text as a formula
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  // The leading mark makes Excel read accented letters correctly.
  return '\ufeff' + [COLUMNS.map(c => c[0]), ...report.list.map(t => COLUMNS.map(c => c[1](t)))].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

// The PDF's built-in font covers Western European letters only.
const plain = v => String(v ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...').normalize('NFC').replace(/[^\n\x20-\x7e\xa0-\xff]/g, '?');
export async function toPdf(report, logo) {
  const { jsPDF, autoTable } = await import('./vendor/pdf.js?v=20261229194747');
  const doc = new jsPDF({ unit: 'pt', format: 'letter', orientation: 'landscape' });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 36, blue = [34, 83, 165], ink = [35, 31, 32], soft = [93, 89, 90];
  doc.setProperties({ title: plain(report.title) });
  if (logo) doc.addImage(logo, 'PNG', M, 24, 150, 150 * 256 / 762);
  doc.setFont('helvetica', 'bold').setFontSize(20).setTextColor(...ink).text(plain(report.title), W - M, 44, { align: 'right' });
  doc.setFont('helvetica', 'normal').setFontSize(10).setTextColor(...soft);
  doc.text(doc.splitTextToSize(plain(report.subtitle), 440), W - M, 60, { align: 'right' });
  const w = (W - 2 * M) / report.figures.length;
  doc.setFillColor(...blue).rect(M, 88, W - 2 * M, 50, 'F').setTextColor(255);
  report.figures.forEach(([k, v], i) => {
    doc.setFont('helvetica', 'bold').setFontSize(17).text(String(v), M + 12 + i * w, 110);
    doc.setFont('helvetica', 'normal').setFontSize(9).text(k, M + 12 + i * w, 126);
  });
  const third = (W - 2 * M - 24) / 3;
  let y = 152;
  report.groups.forEach(([name, rows], i) => {
    const top = rows.length > 9 ? 8 : 9, more = rows.length > 9 ? [['Other', rows.slice(8).reduce((n, r) => n + r.count, 0)]] : [];
    autoTable(doc, {
      head: [[name, 'Tickets']], body: [...rows.slice(0, top).map(r => [plain(r.name), r.count]), ...more], startY: 152, theme: 'plain', tableWidth: third,
      margin: { left: M + i * (third + 12), right: 0 }, styles: { fontSize: 9, cellPadding: 3, textColor: ink }, headStyles: { textColor: blue, lineWidth: { bottom: 1 }, lineColor: blue },
      columnStyles: { 1: { halign: 'right', cellWidth: 48 } }
    });
    y = Math.max(y, doc.lastAutoTable.finalY);
  });
  autoTable(doc, {
    startY: y + 16, margin: { left: M, right: M, bottom: 40 }, rowPageBreak: 'avoid',
    head: [['Business', 'Support needed', 'Processor', 'Status', 'Submitted by', 'Reached out', 'Completed', 'Days active', 'Outcome']],
    body: report.list.map(t => [
      [t.business, t.owner && `Owner: ${t.owner}`, t.contact && `Contact: ${t.contact}`].filter(Boolean).join('\n'), t.supportType, t.processor, STAGES[stageOf(t)], t.createdByName,
      fmt(t.reachedOn), fmt(t.completedOn), daysActive(t), [t.result, t.outcome].filter(Boolean).join(': ')].map(plain)),
    styles: { fontSize: 8.5, cellPadding: 4, textColor: ink, lineColor: [220, 218, 218], lineWidth: { bottom: .5 }, overflow: 'linebreak' }, theme: 'plain',
    headStyles: { fillColor: ink, textColor: 255 }, columnStyles: { 0: { cellWidth: 130 }, 5: { cellWidth: 62 }, 6: { cellWidth: 62 }, 7: { cellWidth: 40 }, 8: { cellWidth: 150 } }
  });
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p).setFont('helvetica', 'normal').setFontSize(8).setTextColor(...soft);
    doc.text(`Created ${fmt(ymd())}`, M, H - 20); doc.text(`Page ${p} of ${pages}`, W - M, H - 20, { align: 'right' });
  }
  return doc.output('blob');
}
