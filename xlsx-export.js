// Makes a real .xlsx file in the browser, without any outside library.
//   downloadXlsx('Students.xlsx', [{ name: 'Students', rows: [['Name', 'Phone'], ['Asha', '98…']] }])
// The first row of each sheet is the heading. Text stays text, so phone numbers keep their digits.
// A Date becomes an Excel date, so that it can be sorted and filtered by month.
(() => {
  'use strict';
  const encoder = new TextEncoder();
  const escapeXml = (value) => String(value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
  });
  function crc32(bytes) {
    let crc = 0xFFFFFFFF;
    for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function columnName(index) {
    let name = '';
    for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + (n - 1) % 26) + name;
    return name;
  }

  function sheetXml(rows) {
    const widths = [];
    const body = rows.map((row, r) => `<row r="${r + 1}">` + row.map((value, c) => {
      if (value === null || value === undefined || value === '') return '';
      widths[c] = Math.min(60, Math.max(widths[c] || 8, (value instanceof Date ? 10 : String(value).length) + 2));
      const ref = `r="${columnName(c)}${r + 1}"${r === 0 ? ' s="1"' : ''}`;
      if (value instanceof Date) return `<c r="${columnName(c)}${r + 1}" s="2"><v>${Math.round(value.getTime() / 864e5) + 25569}</v></c>`; // made from YYYY-MM-DD, so it is midnight UTC
      return typeof value === 'number' ? `<c ${ref}><v>${value}</v></c>` : `<c ${ref} t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
    }).join('') + '</row>').join('');
    const columns = Array.from(widths, (width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width || 10}" customWidth="1"/>`).join('');
    return '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
      (columns ? `<cols>${columns}</cols>` : '') + `<sheetData>${body}</sheetData></worksheet>`;
  }

  function zip(files) {
    const parts = [], directory = [];
    let offset = 0;
    for (const [name, text] of files) {
      const nameBytes = encoder.encode(name), data = encoder.encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + text);
      const header = new DataView(new ArrayBuffer(26)); // shared by the local header and the directory entry
      header.setUint16(0, 20, true); header.setUint16(2, 0x0800, true); header.setUint16(8, 0x0021, true);
      header.setUint32(10, crc32(data), true); header.setUint32(14, data.length, true); header.setUint32(18, data.length, true);
      header.setUint16(22, nameBytes.length, true);
      const shared = new Uint8Array(header.buffer), end = new DataView(new ArrayBuffer(14));
      end.setUint32(10, offset, true);
      parts.push(Uint8Array.of(0x50, 0x4B, 3, 4), shared, nameBytes, data);
      directory.push(Uint8Array.of(0x50, 0x4B, 1, 2, 20, 0), shared, new Uint8Array(end.buffer), nameBytes);
      offset += 30 + nameBytes.length + data.length;
    }
    const size = directory.reduce((sum, part) => sum + part.length, 0), tail = new DataView(new ArrayBuffer(22));
    tail.setUint32(0, 0x06054B50, true); tail.setUint16(8, files.length, true); tail.setUint16(10, files.length, true);
    tail.setUint32(12, size, true); tail.setUint32(16, offset, true);
    return new Blob([...parts, ...directory, tail.buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  function makeXlsx(sheets) {
    const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const packageRel = 'http://schemas.openxmlformats.org/package/2006/relationships';
    const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
    return zip([
      ['[Content_Types].xml', `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${type}.worksheet+xml"/>`).join('')}</Types>`],
      ['_rels/.rels', `<Relationships xmlns="${packageRel}"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
      ['xl/workbook.xml', `<workbook xmlns="${main}" xmlns:r="${rel}"><sheets>${sheets.map((sheet, i) => `<sheet name="${escapeXml(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
      ['xl/_rels/workbook.xml.rels', `<Relationships xmlns="${packageRel}">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>`],
      ['xl/styles.xml', `<styleSheet xmlns="${main}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="15" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`],
      ...sheets.map((sheet, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(sheet.rows)]),
    ]);
  }

  window.makeXlsx = makeXlsx;
  window.downloadXlsx = (fileName, sheets) => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(makeXlsx(sheets));
    link.download = fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  };
})();
