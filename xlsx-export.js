// Builds the full "Expense Tracker" workbook (dashboard + analyses) from the embedded
// template, filling only the Transazioni and Categorie sheets. No dependencies:
// the template is stored as plain XML text and re-zipped with STORE (no compression),
// which Excel, Numbers and LibreOffice all accept.
(function (root) {
  'use strict';
  const Core = root.Core || (typeof require !== 'undefined' ? require('./core.js') : null);

  const CAT_ROWS = 20;                          // Categorie!A2:A21
  // Helper column E of Transazioni, used by the "Categoria" sheet (top 10 movements).
  const HELPER = (r) => `IF(AND($B${r}=Categoria!$C$4,$A${r}>=Categoria!$C$6,$A${r}<Categoria!$C$7),ABS($D${r})+ROW()/1000000000,0)`;

  /** Path of a worksheet part by sheet name, read from workbook.xml and its rels. */
  function sheetPath(template, name) {
    const wb = template['xl/workbook.xml'] || '', rels = template['xl/_rels/workbook.xml.rels'] || '';
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const sm = new RegExp(`<sheet [^>]*name="${esc}"[^>]*r:id="(rId\\d+)"`).exec(wb);
    if (!sm) throw new Error(`Modello Excel inatteso: foglio ${name} mancante`);
    const rm = new RegExp(`<Relationship [^>]*Target="/?(?:xl/)?([^"]+)"[^>]*Id="${sm[1]}"`).exec(rels) ||
      new RegExp(`<Relationship [^>]*Id="${sm[1]}"[^>]*Target="/?(?:xl/)?([^"]+)"`).exec(rels);
    if (!rm) throw new Error(`Modello Excel inatteso: percorso del foglio ${name} mancante`);
    return 'xl/' + rm[1];
  }

  // Strip characters that are illegal in XML 1.0, then escape.
  function xmlText(s) {
    return String(s)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  const strCell = (ref, s, text) =>
    `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${xmlText(text)}</t></is></c>`;
  const numCell = (ref, s, n) => `<c r="${ref}" s="${s}"><v>${n}</v></c>`;

  function styleOf(xml, ref) {
    const m = new RegExp(`<c r="${ref}" s="(\\d+)"`).exec(xml);
    if (!m) throw new Error(`Modello Excel inatteso: cella ${ref} non trovata`);
    return m[1];
  }
  function rowXml(xml, r) {
    const m = new RegExp(`<row r="${r}"[^>]*>[\\s\\S]*?</row>`).exec(xml);
    return m ? m[0] : null;
  }
  function replaceSheetData(xml, rows, lastRef) {
    if (!/<sheetData>[\s\S]*<\/sheetData>/.test(xml)) throw new Error('Modello Excel inatteso: sheetData mancante');
    return xml
      .replace(/<sheetData>[\s\S]*<\/sheetData>/, () => `<sheetData>${rows.join('')}</sheetData>`)
      .replace(/<dimension ref="[^"]*"\/>/, `<dimension ref="A1:${lastRef}"/>`);
  }

  function buildTransazioni(xml, transactions) {
    const header = rowXml(xml, 1);
    const sA = styleOf(xml, 'A2'), sB = styleOf(xml, 'B2'), sC = styleOf(xml, 'C2'), sD = styleOf(xml, 'D2');
    const sE = /<c r="E2" s="(\d+)"/.exec(xml); // present only in templates with the helper column (v3)
    const rows = [header];
    Core.sortedDesc(transactions).forEach((t, i) => {
      const r = i + 2;
      // Round to minutes to avoid floating noise in the serial number.
      const serial = Math.round(Core.excelSerial(t.ts) * 1440) / 1440;
      rows.push(`<row r="${r}">` + numCell(`A${r}`, sA, serial) + strCell(`B${r}`, sB, t.cat) +
        strCell(`C${r}`, sC, t.note || '') + numCell(`D${r}`, sD, (t.cents / 100).toFixed(2)) +
        (sE ? `<c r="E${r}" s="${sE[1]}"><f>${xmlText(HELPER(r))}</f></c>` : '') + '</row>');
    });
    return replaceSheetData(xml, rows, `${sE ? 'E' : 'D'}${Math.max(2, transactions.length + 1)}`);
  }

  function buildCategorie(xml, categories) {
    if (categories.length > CAT_ROWS) throw new Error(`Massimo ${CAT_ROWS} categorie`);
    const s = styleOf(xml, 'A2');
    const rows = [rowXml(xml, 1)];
    for (let i = 0; i < CAT_ROWS; i++) {
      const r = i + 2, c = categories[i];
      const orig = rowXml(xml, r) || '';
      const noteCell = (new RegExp(`<c r="C${r}"[^>]*>[\\s\\S]*?</c>`).exec(orig) || [''])[0]; // keep help notes
      const a = c ? strCell(`A${r}`, s, c.name) : `<c r="A${r}" s="${s}"/>`;
      const b = c ? strCell(`B${r}`, s, c.type) : `<c r="B${r}" s="${s}"/>`;
      rows.push(`<row r="${r}">${a}${b}${noteCell}</row>`);
    }
    // keep any footer rows below the editable block (e.g. the "Celle gialle..." note)
    const re = /<row r="(\d+)"[^>]*>[\s\S]*?<\/row>/g;
    let m, last = CAT_ROWS + 1;
    while ((m = re.exec(xml))) { if (+m[1] > CAT_ROWS + 1) { rows.push(m[0]); last = Math.max(last, +m[1]); } }
    return replaceSheetData(xml, rows, `C${last}`);
  }

  // ---- minimal ZIP writer (STORE) ----
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(buf) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  function zipStore(entries) { // entries: [{name, data: Uint8Array}]
    const enc = new TextEncoder();
    const d = new Date();
    const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const locals = [], centrals = [];
    let offset = 0;
    for (const e of entries) {
      const name = enc.encode(e.name), crc = crc32(e.data), size = e.data.length;
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); // UTF-8 names
      lh.setUint16(8, 0, true); lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true);
      lh.setUint32(14, crc, true); lh.setUint32(18, size, true); lh.setUint32(22, size, true);
      lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
      locals.push(new Uint8Array(lh.buffer), name, e.data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
      ch.setUint16(10, 0, true); ch.setUint16(12, dosTime, true); ch.setUint16(14, dosDate, true);
      ch.setUint32(16, crc, true); ch.setUint32(20, size, true); ch.setUint32(24, size, true);
      ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
      centrals.push(new Uint8Array(ch.buffer), name);
      offset += 30 + name.length + size;
    }
    const cdSize = centrals.reduce((s, a) => s + a.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
    end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
    const parts = [...locals, ...centrals, new Uint8Array(end.buffer)];
    const out = new Uint8Array(parts.reduce((s, a) => s + a.length, 0));
    let p = 0; for (const a of parts) { out.set(a, p); p += a.length; }
    return out;
  }

  /** template: {path: xmlString}; state: {categories, transactions} -> Uint8Array (.xlsx) */
  function buildWorkbook(template, state) {
    if (!template || !template['xl/workbook.xml']) throw new Error('Modello Excel mancante o non valido');
    const SHEET_TX = sheetPath(template, 'Transazioni'), SHEET_CAT = sheetPath(template, 'Categorie');
    if (!template[SHEET_TX] || !template[SHEET_CAT]) throw new Error('Modello Excel mancante o non valido');
    const files = Object.assign({}, template);
    files[SHEET_TX] = buildTransazioni(template[SHEET_TX], state.transactions);
    files[SHEET_CAT] = buildCategorie(template[SHEET_CAT], state.categories);
    const enc = new TextEncoder();
    // [Content_Types].xml first, as Office writes it.
    const names = Object.keys(files).sort((a, b) => (a === '[Content_Types].xml' ? -1 : b === '[Content_Types].xml' ? 1 : 0));
    return zipStore(names.map((name) => ({ name, data: enc.encode(files[name]) })));
  }

  const api = { buildWorkbook, sheetPath, buildTransazioni, buildCategorie, zipStore, crc32, xmlText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.XlsxExport = api;
})(typeof self !== 'undefined' ? self : this);
