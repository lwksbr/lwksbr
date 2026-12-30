// Makes the PDF of one account, of one class or several combined, in the style of the centre's other PDFs.
// Used by class-accounts-page.js: await ClassAccountsPdf.save(account, totals, helpers)
//   account: as sent by /api/class-accounts?class=12;  totals: [[label, amount], ...], the last one is the grand total
//   helpers: names, sums and the file name, worked out by the page
const ClassAccountsPdf = (() => {
  'use strict';
  const FONT_BASE = 'https://cdn.jsdelivr.net/gh/notofonts/notofonts.github.io@noto-monthly-release-24.9.1/fonts/NotoSans/hinted/ttf/NotoSans-';
  const PURPLE = [126, 98, 164], HEAD = [79, 59, 102], INK = [48, 40, 57], LINE = [215, 202, 230], LIGHT = [238, 231, 246], STRIPE = [252, 250, 255], GREY = [100, 91, 110];
  const PAGE_W = 297, PAGE_H = 210, MARGIN = 10;
  const LEAST = 3, MOST = 5; // installments side by side; a sixth one goes on a second line of the same student

  let fontsPromise = null;
  function loadFonts() {
    const load = async (style) => {
      const response = await fetch(FONT_BASE + style + '.ttf', { signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw new Error('Noto Sans font download failed');
      const bytes = new Uint8Array(await response.arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(binary);
    };
    return Promise.all([load('Regular'), load('Bold')]);
  }

  const money = (amount) => Number(amount).toLocaleString('en-IN');
  const ordinal = (n) => n + (n > 10 && n < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
  const shortDate = (iso) => iso.split('-').reverse().join('-').replace(/-\d\d(\d\d)$/, '-$1'); // 11-09-26

  async function save(account, totals, helpers) {
    if (!window.jspdf?.jsPDF?.API.autoTable) throw new Error('The PDF library could not be loaded. Check your internet connection and reload the page.');
    const newPage = () => new window.jspdf.jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
    const doc = newPage(), trial = newPage(); // the trial is only for measuring
    let font = 'helvetica';
    try {
      const [regular, bold] = await (fontsPromise ??= loadFonts());
      for (const target of [doc, trial]) {
        target.addFileToVFS('NotoSans-Regular.ttf', regular);
        target.addFont('NotoSans-Regular.ttf', 'NotoSans', 'normal');
        target.addFileToVFS('NotoSans-Bold.ttf', bold);
        target.addFont('NotoSans-Bold.ttf', 'NotoSans', 'bold');
      }
      font = 'NotoSans';
    } catch (error) { fontsPromise = null; console.warn('Noto Sans unavailable; using Helvetica.', error); }
    const plain = (text) => font === 'NotoSans' ? String(text) : String(text).replace(/₹\s*/g, 'Rs. ').replace(/[–—]/g, '-'); // Helvetica has no rupee sign
    const write = (text, x, y, { size = 9, bold = false, color = INK, align = 'left' } = {}) => {
      doc.setFont(font, bold ? 'bold' : 'normal').setFontSize(size).setTextColor(...color);
      doc.text(text, x, y, { align });
    };

    // ---------- Heading ----------
    const { classes, joint, students } = account, { classNames, join, feesOf, dueOf, pendingOf } = helpers, centre = PAGE_W / 2;
    const lastPaid = students.flatMap((row) => row.payments.map((item) => item.paid_on)).sort().at(-1);
    write('Lightworkers Brahamaputra', centre, 13, { size: 15, bold: true, color: PURPLE, align: 'center' });
    write('401, 4th Floor, Advika Tower, MG Road, Pan Bazar, Guwahati, Assam - 781001', centre, 17.5, { size: 8, align: 'center' });
    const title = doc.setFont(font, 'bold').setFontSize(10).splitTextToSize(plain(`Students for ${join(classes.map((klass) => `${klass.course} on ${Records.classDates(klass)}`))}`), PAGE_W - 2 * MARGIN);
    write(title, centre, 25, { size: 10, bold: true, align: 'center' });
    let y = 25 + (title.length - 1) * 4.2;
    // The trainer or place is written once when it is the same for every class.
    const detail = (label, key) => {
      const known = classes.map((klass, i) => [klass[key], classNames[i]]).filter(([value]) => value), same = known.length === classes.length && new Set(known.map(([value]) => value)).size === 1;
      return known.length ? `${label}: ${same ? known[0][0] : known.map(([value, name]) => `${value} (${name})`).join(', ')}` : '';
    };
    const about = [detail('Trainer', 'trainer'), detail('Place', 'place'), lastPaid && `Accounts till ${Records.showDate(lastPaid)}`].filter(Boolean).join('   |   ');
    if (about) {
      const lines = doc.setFont(font, 'normal').setFontSize(8.5).splitTextToSize(plain(about), PAGE_W - 2 * MARGIN);
      write(lines, centre, y += 4.8, { size: 8.5, align: 'center' });
      y += (lines.length - 1) * 3.6;
    }
    doc.setDrawColor(...LINE).setLineWidth(0.3).line(MARGIN, y + 3, PAGE_W - MARGIN, y + 3);

    // ---------- Students ----------
    // Combined accounts have a fee for each class, the discount and the total to pay, so fewer installments fit side by side.
    const most = Math.max(0, ...students.map((row) => row.payments.length)), across = joint ? (classes.length > 3 ? 2 : 3) : Math.min(MOST, Math.max(LEAST, most));
    const feeText = (place) => !place ? '-' : place.fee === null ? 'Not set' : money(place.fee);
    const feeHeads = joint ? [...classNames.map((name) => `${plain(name)} Fee`), 'Discount', 'Total to Pay'] : ['Total Fee'];
    const head = [[
      { content: 'S No', rowSpan: 2 }, { content: 'Name', rowSpan: 2 }, ...feeHeads.map((content) => ({ content, rowSpan: 2, styles: joint ? { fontSize: 7, cellPadding: { vertical: 1, horizontal: 0.8 } } : {} })),
      ...Array.from({ length: across }, (_, i) => ({ content: Array.from({ length: Math.max(1, Math.ceil((most - i) / across)) }, (_, k) => ordinal(i + 1 + k * across)).join(' / ') + ' Installment', colSpan: 3 })),
      { content: 'Pending by Student', rowSpan: 2 },
    ], Array.from({ length: across }, () => ['Date', 'Amount', 'Mode']).flat()];
    const body = students.flatMap((row, i) => {
      const lines = Math.max(1, Math.ceil(row.payments.length / across)), pending = pendingOf(row);
      const fill = i % 2 ? { fillColor: STRIPE } : {}, tall = (content, styles) => ({ content, rowSpan: lines, styles: { ...styles, ...fill } });
      return Array.from({ length: lines }, (_, line) => {
        const paid = Array.from({ length: across }, (_, k) => {
          const item = row.payments[line * across + k];
          return [[item ? shortDate(item.paid_on) : '', 'center'], [item ? money(item.amount) : '', 'right'], [item ? item.mode : '', 'center']].map(([content, halign]) => ({ content, styles: { halign, ...fill } }));
        }).flat();
        const reviewer = (place) => place?.type === 'reviewer';
        return line ? paid : [
          tall(String(i + 1), { halign: 'center' }), tall(plain(row.name) + (!joint && reviewer(row.places[0]) ? ' (Reviewer)' : '')),
          ...row.places.map((place) => tall(feeText(place) + (joint && reviewer(place) ? '\n(Reviewer)' : ''), { halign: 'right' })),
          ...(joint ? [tall(row.discount ? money(row.discount) : '-', { halign: 'right' }), tall(money(dueOf(row)), { halign: 'right', fontStyle: 'bold' })] : []),
          ...paid, tall(money(pending), { halign: 'right', fontStyle: pending ? 'bold' : 'normal' })];
      });
    });
    const dark = { fillColor: LIGHT, textColor: HEAD, fontStyle: 'bold' }, sum = (pick) => students.reduce((total, row) => total + pick(row), 0);
    const sums = joint ? [...classes.map((_, i) => sum((row) => row.places[i]?.fee || 0)), sum((row) => row.discount), sum(dueOf)] : [sum(feesOf)];
    body.push([{ content: joint ? 'TOTAL' : 'TOTAL TO BE RECEIVED', colSpan: 2, styles: dark }, ...sums.map((amount) => ({ content: money(amount), styles: { ...dark, halign: 'right' } })), { content: '', colSpan: across * 3 + 1, styles: dark }]);
    const start = joint ? [9, 40, ...classes.map(() => 21), 16, 18] : [10, 46, 18];
    const narrow = joint || across === MOST, part = (PAGE_W - 2 * MARGIN - start.reduce((a, b) => a + b) - 20) / across / 3;
    const widths = [...start, ...Array.from({ length: across }, () => [part * 1.12, part * 1.06, part * 0.82]).flat(), 20];
    const look = (vertical) => ({ theme: 'grid', styles: { font, fontSize: narrow ? 7.4 : 8.2, cellPadding: { vertical, horizontal: narrow ? 1 : 1.6 }, textColor: INK, lineColor: LINE, lineWidth: 0.2, overflow: 'linebreak', valign: 'middle' }, headStyles: { ...dark, halign: 'center' }, rowPageBreak: 'avoid' });
    const table = (vertical) => ({ ...look(vertical), startY: y + 6, head, body, margin: { left: MARGIN, right: MARGIN, top: 12, bottom: 16 }, columnStyles: Object.fromEntries(widths.map((cellWidth, i) => [i, { cellWidth }])) });
    const note = account.footnote ? doc.setFont(font, 'normal').setFontSize(8.5).splitTextToSize(plain(account.footnote), 150) : [];
    const need = (vertical) => 6 + Math.max(totals.length * (3.4 + 2 * vertical), note.length * 4 + 6) + 19; // height of everything below the table
    // Tighten the rows only as much as needed to keep a normal class on one page. A larger class keeps the normal spacing.
    const fits = (vertical) => {
      trial.addPage();
      const before = trial.getNumberOfPages();
      trial.autoTable(table(vertical));
      return trial.getNumberOfPages() === before && trial.lastAutoTable.finalY + need(vertical) <= PAGE_H - 9;
    };
    const spacing = [1.7, 1.4, 1.1, 0.8].find(fits) ?? 1.7;
    doc.autoTable(table(spacing));

    // ---------- Totals, note and signatures stay together ----------
    y = doc.lastAutoTable.finalY + 6;
    if (y + need(spacing) - 6 > PAGE_H - 9) { doc.addPage(); y = 14; }
    const lastRow = totals.length - 1;
    doc.autoTable({
      ...look(spacing), startY: y, tableWidth: 105, margin: { left: PAGE_W - MARGIN - 105, bottom: 10 }, styles: { ...look(spacing).styles, fontSize: 8.2 },
      body: totals.map(([label, amount], i) => [label, `Rs. ${money(amount)}`].map((content, k) => ({ content, styles: { ...(i === lastRow ? dark : {}), halign: k ? 'right' : 'left' } }))),
      columnStyles: { 0: { cellWidth: 70 }, 1: { cellWidth: 35 } },
    });
    if (note.length) {
      write('NOTE', MARGIN, y + 3.5, { size: 8.5, bold: true, color: PURPLE });
      write(note, MARGIN, y + 8, { size: 8.5 });
    }
    y = Math.max(doc.lastAutoTable.finalY, y + 6 + note.length * 4) + 12;
    doc.setDrawColor(...PURPLE).setLineWidth(0.3).line(MARGIN + 10, y, MARGIN + 75, y).line(PAGE_W - MARGIN - 75, y, PAGE_W - MARGIN - 10, y);
    write('Prepared By', MARGIN + 42.5, y + 4.5, { size: 8, align: 'center' });
    write('Authorised Signatory', PAGE_W - MARGIN - 42.5, y + 4.5, { size: 8, align: 'center' });

    const pages = doc.getNumberOfPages();
    for (let page = 1; page <= pages; page++) { doc.setPage(page); write(`Page ${page} of ${pages}`, centre, PAGE_H - 5, { size: 8, color: GREY, align: 'center' }); }
    doc.save(helpers.fileName);
  }
  return { save };
})();
