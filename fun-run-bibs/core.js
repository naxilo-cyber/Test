/* Fun Run bib engine: a browser port of the fun-run-bib skill's funrun_bibs.py.
 *
 * Per bib it changes exactly three things in the design's own content stream and
 * leaves every other byte of that stream alone:
 *   1. big number '5245'  -> BIB NAME (Outfit ExtraBold outlines, white)
 *   2. Thai flag in heart -> the runner's country flag (vector, clipped by the heart)
 *   3. corner '9700'      -> ORDER NUMBER (Rubik Medium 9 pt) + BIB NUMBER (16 pt)
 * and swaps the red panel to the print build.
 *
 * Nothing here touches the DOM, so the same file runs in the page and under Node
 * (tools/parity_test.mjs compares its output with the Python script's).
 * Static data (glyph outlines, flags, layout constants) comes from assets.js, which
 * tools/build_assets.py generates from the skill's script.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FunRunBibs = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ------------------------------------------------------------------ helpers
  function b64ToBytes(s) {
    if (typeof atob === 'function') {
      const bin = atob(s), out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    return new Uint8Array(Buffer.from(s, 'base64'));
  }

  function latin1(s) {
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 255;
    return out;
  }

  function concat(parts, sep) {
    let len = 0;
    parts.forEach((p, i) => { len += p.length + (sep && i ? sep.length : 0); });
    const out = new Uint8Array(len);
    let o = 0;
    parts.forEach((p, i) => {
      if (sep && i) { out.set(sep, o); o += sep.length; }
      out.set(p, o); o += p.length;
    });
    return out;
  }

  /** A user-facing problem (bad file, wrong design). The message is shown as written. */
  class BibError extends Error {
    constructor(message, code) { super(message); this.name = 'BibError'; this.code = code || 'error'; }
  }

  /** Python's f"{v:.4f}".rstrip('0').rstrip('.'), including its round-half-even on exact ties. */
  function n(v) {
    let s;
    const a = Math.abs(v), t = a * 32;
    if (t < 1e12 && Number.isInteger(t) && t % 2 === 1) {      // an odd 32nd is the only exact tie at 4 decimals
      const lo = Math.floor(a * 10000);
      s = (v < 0 ? '-' : '') + ((lo % 2 === 0 ? lo : lo + 1) / 10000).toFixed(4);
    } else {
      s = v.toFixed(4);
    }
    s = s.replace(/0+$/, '').replace(/\.$/, '');
    return (s === '-0' || s === '') ? '0' : s;
  }

  // Python's str.split() whitespace set (JS \s differs slightly).
  const PY_WS = /[\t\n\x0b\x0c\r\x1c-\x1f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/g;
  const str = (v) => String(v || '');                           // Python: str(v or '')
  const squash = (v) => str(v).split(PY_WS).filter(Boolean).join(' ');
  const stripAllWs = (v) => str(v).split(PY_WS).filter(Boolean).join('');

  /** Trim stray spaces and line breaks, typographic apostrophe, capitals. */
  function cleanName(v) { return squash(v).replace(/'/g, '\u2019').toUpperCase(); }

  // ----------------------------------------------------------- Part 1: the list
  const HEAD = (c) => squash(c).toUpperCase();

  /** Split one BIB DETAILS cell: one bib per line, name and country around the LAST hyphen. */
  function splitBibDetails(cell) {
    return str(cell).split(/\r\n|\n|\r/).map((l) => l.trim()).filter(Boolean).map((line) => {
      const i = line.lastIndexOf('-');
      if (i < 0) return { name: line, country: '', noHyphen: true };
      return { name: line.slice(0, i).trim(), country: line.slice(i + 1).trim() };
    });
  }

  /**
   * Read a sheet (array of rows) that is either the kit order export (has BIB DETAILS)
   * or an already cleaned list (Order Number | Bib Name | Country).
   * Returns { kind, headerRow, entries: [{order, name, country, sourceRow, noHyphen}], notes, stats }.
   */
  function parseSheet(aoa) {
    const rows = (aoa || []).map((r) => (Array.isArray(r) ? r : []));
    let headerRow = -1, kind = null, head = null;
    for (let i = 0; i < Math.min(rows.length, 25) && headerRow < 0; i++) {
      const h = rows[i].map(HEAD);
      if (!h.includes('ORDER NUMBER')) continue;
      if (h.includes('BIB NAME') && h.includes('COUNTRY')) { headerRow = i; kind = 'clean'; head = h; }
      else if (h.includes('BIB DETAILS')) { headerRow = i; kind = 'export'; head = h; }
    }
    if (headerRow < 0) {
      const first = rows.find((r) => r.some((v) => str(v).trim())) || [];
      throw new BibError('This sheet has no "Order Number" column together with "BIB DETAILS" (the kit order export) '
        + 'or "Bib Name" and "Country" (a cleaned list). Its first row reads: '
        + (first.map((v) => squash(v)).filter(Boolean).join(' | ') || '(empty)') + '.', 'no_columns');
    }
    const iOrder = head.indexOf('ORDER NUMBER');
    const entries = [], notes = [];
    const stats = { kind, orders: 0, qtyTotal: null, qtyMismatches: [] };
    const blank = (r) => !r.some((v) => v !== null && v !== undefined && v !== '');
    if (kind === 'clean') {
      const iName = head.indexOf('BIB NAME'), iCountry = head.indexOf('COUNTRY');
      for (let r = headerRow + 1; r < rows.length; r++) {
        if (blank(rows[r])) continue;
        entries.push({ order: str(rows[r][iOrder]), name: str(rows[r][iName]), country: str(rows[r][iCountry]), sourceRow: r + 1 });
      }
      stats.orders = new Set(entries.map((e) => stripAllWs(e.order))).size;
    } else {
      const iBib = head.indexOf('BIB DETAILS'), iQty = head.indexOf('QTY');
      let qtyTotal = 0, qtySeen = false;
      for (let r = headerRow + 1; r < rows.length; r++) {
        if (blank(rows[r])) continue;
        const order = str(rows[r][iOrder]);
        const bibs = splitBibDetails(rows[r][iBib]);
        stats.orders++;
        if (iQty >= 0 && str(rows[r][iQty]).trim() !== '') {
          const q = Number(rows[r][iQty]);
          if (Number.isFinite(q)) {
            qtySeen = true; qtyTotal += q;
            if (q !== bibs.length) stats.qtyMismatches.push({ row: r + 1, order: squash(order), qty: q, bibs: bibs.length });
          }
        }
        if (!bibs.length) notes.push({ row: r + 1, order: squash(order), kind: 'no_bib', text: 'no bib details' });
        bibs.forEach((b) => entries.push({ order, name: b.name, country: b.country, sourceRow: r + 1, noHyphen: !!b.noHyphen }));
      }
      if (qtySeen) stats.qtyTotal = qtyTotal;
    }
    return { kind, headerRow, entries, notes, stats };
  }

  /** A small RFC 4180 reader: text -> array of rows. */
  function parseCsv(text) {
    const rows = [];
    let row = [], cell = '', quoted = false;
    text = String(text).replace(/^\ufeff/, '');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
      } else if (c === '"') quoted = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  // ------------------------------------------------------- content stream lexer
  const isWs = (c) => c === 0 || c === 9 || c === 10 || c === 12 || c === 13 || c === 32;
  const isDelim = (c) => c === 40 || c === 41 || c === 60 || c === 62 || c === 91 || c === 93 || c === 123 || c === 125 || c === 47 || c === 37;

  /**
   * Split a page content stream into instructions, each with the byte range it occupies:
   * [{ op, operands, start, end }]. Operands: number | {name} | {str: Uint8Array} | array | {dict} | boolean | null.
   */
  function parseContentStream(b) {
    const len = b.length, out = [];
    let i = 0, operands = [], opStart = -1;

    function skip() {
      for (;;) {
        while (i < len && isWs(b[i])) i++;
        if (i < len && b[i] === 37) { while (i < len && b[i] !== 10 && b[i] !== 13) i++; } else return;
      }
    }
    function regular() {
      const s = i;
      while (i < len && !isWs(b[i]) && !isDelim(b[i])) i++;
      let t = '';
      for (let k = s; k < i; k++) t += String.fromCharCode(b[k]);
      return t;
    }
    function literal() {
      i++;
      const o = [];
      let depth = 1;
      while (i < len) {
        const c = b[i++];
        if (c === 92) {
          const d = b[i++];
          if (d === 110) o.push(10); else if (d === 114) o.push(13); else if (d === 116) o.push(9);
          else if (d === 98) o.push(8); else if (d === 102) o.push(12);
          else if (d === 13) { if (b[i] === 10) i++; } else if (d === 10) { /* line continuation */ }
          else if (d >= 48 && d <= 55) {
            let v = d - 48;
            for (let k = 0; k < 2 && b[i] >= 48 && b[i] <= 55; k++) v = v * 8 + (b[i++] - 48);
            o.push(v & 255);
          } else if (d !== undefined) o.push(d);
        } else if (c === 40) { depth++; o.push(c); }
        else if (c === 41) { if (--depth === 0) break; o.push(c); }
        else if (c === 13) { o.push(10); if (b[i] === 10) i++; }
        else o.push(c);
      }
      return { str: Uint8Array.from(o) };
    }
    function hex() {
      i++;
      const o = [];
      let hi = -1;
      while (i < len && b[i] !== 62) {
        const c = b[i++];
        const v = c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1;
        if (v < 0) continue;
        if (hi < 0) hi = v; else { o.push(hi * 16 + v); hi = -1; }
      }
      if (hi >= 0) o.push(hi * 16);
      i++;
      return { str: Uint8Array.from(o) };
    }
    function object() {            // called with i on a non-whitespace byte; returns undefined for an operator
      const c = b[i];
      if (c === 40) return literal();
      if (c === 60) {
        if (b[i + 1] === 60) {
          i += 2;
          const d = {};
          for (;;) {
            skip();
            if (i >= len) break;
            if (b[i] === 62 && b[i + 1] === 62) { i += 2; break; }
            const k = object();
            skip();
            if (i >= len || (b[i] === 62 && b[i + 1] === 62)) { i = Math.min(len, i + 2); break; }
            const v = object();
            if (k && typeof k === 'object' && 'name' in k) d[k.name] = v instanceof Op ? null : v;
          }
          return { dict: d };
        }
        return hex();
      }
      if (c === 91) {
        i++;
        const a = [];
        for (;;) {
          skip();
          if (i >= len) break;
          if (b[i] === 93) { i++; break; }
          const v = object();
          a.push(v instanceof Op ? null : v);
        }
        return a;
      }
      if (c === 47) {
        i++;
        return { name: regular().replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))) };
      }
      if (c === 41 || c === 62 || c === 93 || c === 123 || c === 125) { i++; return null; }   // stray delimiter
      const t = regular();
      if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) return parseFloat(t);
      if (t === 'true') return true;
      if (t === 'false') return false;
      if (t === 'null') return null;
      return new Op(t);
    }
    function Op(t) { this.t = t; }

    for (;;) {
      skip();
      if (i >= len) break;
      const at = i;
      const v = object();
      if (!(v instanceof Op)) {
        if (!operands.length) opStart = at;
        operands.push(v);
        continue;
      }
      let end = i;
      if (v.t === 'BI') {          // inline image: skip the dictionary, then the data up to a free-standing EI
        let j = i;
        while (j < len && !(b[j] === 73 && b[j + 1] === 68 && isWs(b[j - 1]) && (j + 2 >= len || isWs(b[j + 2])))) j++;
        j += 3;
        while (j < len && !(b[j] === 69 && b[j + 1] === 73 && isWs(b[j - 1]) && (j + 2 >= len || isWs(b[j + 2]) || isDelim(b[j + 2])))) j++;
        if (j >= len) throw new BibError('The design has an inline image this tool cannot read.', 'inline_image');
        i = end = j + 2;
      }
      out.push({ op: v.t, operands, start: operands.length ? opStart : at, end });
      operands = [];
    }
    return out;
  }

  const sameBytes = (a, text) => a.length === text.length && a.every((v, k) => v === text.charCodeAt(k));

  /** Locate what gets replaced, by content: '5245' text, '9700' text, the heart flag group. */
  function findBlocks(ins) {
    let bt = 0;
    const found = {};
    ins.forEach((x, i) => {
      if (x.op === 'BT') bt = i;
      else if (x.op === 'ET') {
        const bytes = [];
        for (let k = bt; k <= i; k++) {
          const o = ins[k];
          const src = o.op === 'Tj' ? o.operands : o.op === 'TJ' && Array.isArray(o.operands[0]) ? o.operands[0] : [];
          src.forEach((v) => { if (v && v.str) bytes.push(...v.str); });
        }
        if (sameBytes(bytes, '5245')) found.number = [bt, i];
        else if (sameBytes(bytes, '9700')) found.corner = [bt, i];
      }
    });
    if (!found.number || !found.corner) {
      throw new BibError('This is not the approved bib design: the big "5245" and the corner "9700" were not found as live text. '
        + 'Use the "Fun Run BIB Design 2026 Final" PDF.', 'not_template');
    }
    const i = found.number[1] + 1;
    if (!ins[i] || ins[i].op !== 'q') {
      throw new BibError('The design\u2019s layout has changed: the heart was not found straight after the big number.', 'layout_changed');
    }
    let depth = 0, j = i;
    for (;; j++) {
      if (j >= ins.length) throw new BibError('The design\u2019s layout has changed: the heart group never closes.', 'layout_changed');
      if (ins[j].op === 'q') depth++; else if (ins[j].op === 'Q') depth--;
      if (depth === 0) break;
    }
    let k = i;
    while (k < j && ins[k].op !== 'W') k++;
    if (k >= j || !ins[k + 1] || ins[k + 1].op !== 'n' || k + 1 >= j) {
      throw new BibError('The design\u2019s layout has changed: the heart is not a clipping shape any more.', 'layout_changed');
    }
    found.flag = [i, k + 1, j];                       // q .. W n (heart clip kept) .. Q
    if (!(found.number[0] < i && j < found.corner[0])) {
      throw new BibError('The design\u2019s layout has changed: the corner number no longer comes after the heart.', 'layout_changed');
    }
    return found;
  }

  /** The heart's clip outline as a polygon (PDF points), curves flattened. */
  function heartPolygon(ins, blocks, steps) {
    steps = steps || 24;
    const pts = [];
    let cur = null;
    for (let k = blocks.flag[0] + 1; k < blocks.flag[1] - 1; k++) {
      const o = ins[k].op, v = ins[k].operands;
      if (o === 'm' || o === 'l') { cur = [v[0], v[1]]; pts.push(cur); }
      else if (o === 'c' && cur) {
        const p0 = cur, p1 = [v[0], v[1]], p2 = [v[2], v[3]], p3 = [v[4], v[5]];
        for (let s = 1; s <= steps; s++) {
          const t = s / steps, mt = 1 - t;
          pts.push([0, 1].map((d) => mt ** 3 * p0[d] + 3 * mt * mt * t * p1[d] + 3 * mt * t * t * p2[d] + t ** 3 * p3[d]));
        }
        cur = p3;
      }
    }
    return pts;
  }

  // ------------------------------------------------- reading an embedded font
  /** Just enough of a TrueType file to look up a character's glyph and its advance width. */
  function readTtf(d) {
    const dv = new DataView(d.buffer, d.byteOffset, d.byteLength), tables = {};
    const count = dv.getUint16(4);
    for (let i = 0; i < count; i++) {
      const o = 12 + i * 16;
      tables[String.fromCharCode(d[o], d[o + 1], d[o + 2], d[o + 3])] = dv.getUint32(o + 8);
    }
    const lookups = [];
    if (tables.cmap !== undefined) {
      const c = tables.cmap, nt = dv.getUint16(c + 2);
      for (let i = 0; i < nt; i++) {
        const sub = c + dv.getUint32(c + 4 + i * 8 + 4), format = dv.getUint16(sub);
        if (format === 0) lookups.push((code) => (code < 256 ? dv.getUint8(sub + 6 + code) : 0));
        else if (format === 6) {
          const first = dv.getUint16(sub + 6), n = dv.getUint16(sub + 8);
          lookups.push((code) => (code >= first && code < first + n ? dv.getUint16(sub + 10 + (code - first) * 2) : 0));
        } else if (format === 4) {
          const segX2 = dv.getUint16(sub + 6), end = sub + 14, start = end + segX2 + 2, delta = start + segX2, range = delta + segX2;
          lookups.push((code) => {
            if (code > 0xffff) return 0;
            for (let k = 0; k < segX2; k += 2) {
              if (dv.getUint16(end + k) < code) continue;
              if (dv.getUint16(start + k) > code) return 0;
              const ro = dv.getUint16(range + k);
              if (!ro) return (code + dv.getUint16(delta + k)) & 0xffff;
              const g = dv.getUint16(range + k + ro + (code - dv.getUint16(start + k)) * 2);
              return g ? (g + dv.getUint16(delta + k)) & 0xffff : 0;
            }
            return 0;
          });
        } else if (format === 12) {
          const groups = dv.getUint32(sub + 12);
          lookups.push((code) => {
            for (let k = 0; k < groups; k++) {
              const g = sub + 16 + k * 12, a = dv.getUint32(g), z = dv.getUint32(g + 4);
              if (code >= a && code <= z) return dv.getUint32(g + 8) + (code - a);
            }
            return 0;
          });
        }
      }
    }
    const nh = tables.hhea !== undefined ? dv.getUint16(tables.hhea + 34) : 0;
    return {
      /** Glyph id for a character code, trying each cmap subtable with the code and its symbol-font twin. */
      glyph(code) {
        for (const look of lookups) for (const c of [code, 0xf000 + code]) { const g = look(c); if (g) return g; }
        return 0;
      },
      advance(g) { return nh && tables.hmtx !== undefined ? dv.getUint16(tables.hmtx + 4 * Math.min(g, nh - 1)) : NaN; },
    };
  }

  /** Exact bounding box of an outline given as [{type: 'M'|'L'|'Q'|'C'|'Z', values}] (curve extremes included). */
  function pathBounds(cmds) {
    const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
    let cur = [0, 0];
    const add = (d, v) => { if (v < lo[d]) lo[d] = v; if (v > hi[d]) hi[d] = v; };
    for (const c of cmds) {
      const v = c.values;
      if (c.type === 'M' || c.type === 'L') { add(0, v[0]); add(1, v[1]); cur = [v[0], v[1]]; }
      else if (c.type === 'Q') {
        for (let d = 0; d < 2; d++) {
          const p0 = cur[d], p1 = v[d], p2 = v[2 + d], den = p0 - 2 * p1 + p2;
          add(d, p2);
          if (den) { const t = (p0 - p1) / den; if (t > 0 && t < 1) add(d, (1 - t) * (1 - t) * p0 + 2 * (1 - t) * t * p1 + t * t * p2); }
        }
        cur = [v[2], v[3]];
      } else if (c.type === 'C') {
        for (let d = 0; d < 2; d++) {
          const p0 = cur[d], p1 = v[d], p2 = v[2 + d], p3 = v[4 + d];
          add(d, p3);
          const a = -p0 + 3 * p1 - 3 * p2 + p3, b = 2 * (p0 - 2 * p1 + p2), cc = p1 - p0;
          const roots = Math.abs(a) < 1e-12 ? (b ? [-cc / b] : []) : (() => {
            const disc = b * b - 4 * a * cc;
            return disc < 0 ? [] : [(-b + Math.sqrt(disc)) / (2 * a), (-b - Math.sqrt(disc)) / (2 * a)];
          })();
          roots.forEach((t) => { if (t > 0 && t < 1) add(d, (1 - t) ** 3 * p0 + 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t * t * p2 + t ** 3 * p3); });
        }
        cur = [v[4], v[5]];
      }
    }
    return lo[0] === Infinity ? null : [lo[0], lo[1], hi[0], hi[1]];
  }

  // ------------------------------------------------------------------- engine
  /**
   * opts: { assets (FRB_ASSETS), PDFLib (pdf-lib), hbjs (harfbuzzjs 0.3.x wrapper) }
   */
  async function createEngine(opts) {
    const A = opts.assets, L = opts.PDFLib, C = A.layout;
    const wasm = await WebAssembly.instantiate(b64ToBytes(A.hbWasm));
    // The HarfBuzz wrapper keeps views on the WASM memory that go stale if the memory grows.
    // Give it room up front, and rebuild the wrapper if it ever grows anyway.
    const memory = wasm.instance.exports.memory;
    try { memory.grow(128); } catch (e) { /* a fixed-size memory is fine too */ }
    let hbWrap = opts.hbjs(wasm.instance), hbBuffer = memory.buffer;
    const hbNow = () => {
      if (memory.buffer !== hbBuffer) { hbWrap = opts.hbjs(wasm.instance); hbBuffer = memory.buffer; }
      return hbWrap;
    };
    const hb = { createBlob: (d) => hbNow().createBlob(d), createFace: (b, i) => hbNow().createFace(b, i),
      createFont: (f) => hbNow().createFont(f), createBuffer: () => hbNow().createBuffer(), shape: (f, b) => hbNow().shape(f, b) };
    const Name = (s) => L.PDFName.of(s);

    // ---------------------------------------------------------------- text
    function makeFace(data) {
      const blob = hb.createBlob(b64ToBytes(data.ttf));
      const font = hb.createFont(hb.createFace(blob, 0));
      const paths = data.paths, bounds = data.bounds;
      const own = readTtf(b64ToBytes(data.ttf));
      const self = {
        cap: data.cap,
        boundsOf: (g) => bounds[g],
        advanceOf: (g) => own.advance(g),
        /** [[glyphId, x, y, index of the character it came from], ...] in font units. */
        shape(text) {
          const buf = hb.createBuffer();
          buf.addText(text);
          buf.guessSegmentProperties();
          hb.shape(font, buf);                       // kern and liga are HarfBuzz defaults
          const res = buf.json();
          buf.destroy();
          const glyphs = [];
          let x = 0;
          for (const g of res) { glyphs.push([g.g, x + g.dx, g.dy, g.cl]); x += g.ax; }
          return glyphs;
        },
        /** Left and right edge of the drawn shapes; null when nothing is drawn. */
        ink(glyphs) {
          let lo = Infinity, hi = -Infinity;
          for (const [g, x] of glyphs) {
            const bb = bounds[g];
            if (!bb) continue;
            if (x + bb[0] < lo) lo = x + bb[0];
            if (x + bb[2] > hi) hi = x + bb[2];
          }
          return lo === Infinity ? null : [lo, hi];
        },
        outline(glyphs, s, x0, y0) {
          const ops = [];
          for (const [g, x, y] of glyphs) {
            const dx = x0 + x * s, dy = y0 + y * s, p = paths[g];
            const t = (px, py) => n(dx + px * s) + ' ' + n(dy + py * s);
            let cx = 0, cy = 0;
            for (let i = 0; i < p.length;) {
              const c = p[i];
              if (c === 0) { ops.push(t(p[i + 1], p[i + 2]) + ' m'); cx = p[i + 1]; cy = p[i + 2]; i += 3; }
              else if (c === 1) { ops.push(t(p[i + 1], p[i + 2]) + ' l'); cx = p[i + 1]; cy = p[i + 2]; i += 3; }
              else if (c === 2) {
                ops.push(t(p[i + 1], p[i + 2]) + ' ' + t(p[i + 3], p[i + 4]) + ' ' + t(p[i + 5], p[i + 6]) + ' c');
                cx = p[i + 5]; cy = p[i + 6]; i += 7;
              } else if (c === 4) {                  // quadratic -> cubic, exactly as fontTools' BasePen does it
                const qx = p[i + 1], qy = p[i + 2], ex = p[i + 3], ey = p[i + 4];
                const ax = cx + 0.66666666666666667 * (qx - cx), ay = cy + 0.66666666666666667 * (qy - cy);
                const bx = ex + 0.66666666666666667 * (qx - ex), by = ey + 0.66666666666666667 * (qy - ey);
                ops.push(t(ax, ay) + ' ' + t(bx, by) + ' ' + t(ex, ey) + ' c');
                cx = ex; cy = ey; i += 5;
              } else { ops.push('h'); i += 1; }
            }
          }
          return ops;
        },
      };
      return self;
    }
    const outfit = makeFace(A.fonts.outfit), rubik = makeFace(A.fonts.rubik);

    const refInk = outfit.ink(outfit.shape('5245'));
    /** Outfit ExtraBold, full number size if it fits NAME_MAX_W, centred where '5245' was. */
    function nameOps(name) {
      const S = C.NUM_SIZE / 1000, cap = outfit.cap;
      const inkCenter = C.NUM_X + S * (refInk[0] + refInk[1]) / 2;
      const nameMid = C.NUM_BASE + cap * S / 2;
      const glyphs = outfit.shape(name.toUpperCase());
      const ink = outfit.ink(glyphs);
      if (!ink) throw new BibError('The name "' + name + '" has nothing to print.', 'empty_name');
      const lo = ink[0], hi = ink[1];
      const size = (hi - lo) * S <= C.NAME_MAX_W ? C.NUM_SIZE : C.NUM_SIZE * C.NAME_MAX_W / ((hi - lo) * S);
      const s = size / 1000;
      return { ops: outfit.outline(glyphs, s, inkCenter - s * (lo + hi) / 2, nameMid - cap * s / 2), size };
    }

    /** Order number + bib number, Rubik Medium, both centred on the heart's axis. */
    function cornerOps(order, bib) {
      const cap = rubik.cap;
      const top = C.CORNER_BASE + C.CORNER_SIZE / 1000 * cap;          // cap top of the design's 9700
      const line = (text, size, capTop) => {
        const s = size / 1000, g = rubik.shape(text), ink = rubik.ink(g);
        if (!ink) return [];
        return rubik.outline(g, s, C.HCX - s * (ink[0] + ink[1]) / 2, capTop - s * cap);
      };
      let ops = order ? line(order, C.ORDER_SIZE, top) : [];
      if (bib) ops = ops.concat(line(bib, C.BIB_SIZE, top - C.ORDER_SIZE / 1000 * cap - C.BIB_GAP));
      return ops;
    }

    /** Characters of `text` the typeface cannot draw (HarfBuzz falls back to the empty-box glyph, id 0). */
    function missingChars(which, text) {
      const f = which === 'outfit' ? outfit : rubik, bad = [];
      for (const g of f.shape(text)) {
        if (g[0] !== 0) continue;
        const ch = String.fromCodePoint(text.codePointAt(g[3]));
        if (!bad.includes(ch)) bad.push(ch);
      }
      return bad;
    }

    // ---------------------------------------------------------------- data
    const cleanCountry = (v) => A.aliases[squash(v).toUpperCase()] || null;

    /**
     * Turn list entries into print rows, the way the script's read_list does.
     * entries: [{order, name, country}], start: first bib number (or null).
     * Returns { rows: [{name, country, bib, order, issues}], notes, unknown: {TYPED: [line numbers]} }.
     */
    function prepareRows(entries, start) {
      const rows = [], notes = [], unknown = {};
      entries.forEach((e, idx) => {
        const line = idx + 2;                          // row number in the cleaned sheet (header is row 1)
        const rawName = str(e.name), rawCountry = str(e.country);
        const name = cleanName(rawName), country = cleanCountry(rawCountry);
        const order = stripAllWs(e.order);
        const bib = start === null || start === undefined ? '' : String(start + idx);
        const issues = [];
        if (rawName !== squash(rawName) || rawName.includes("'")) notes.push({ line, kind: 'name', from: rawName, to: name });
        const typed = squash(rawCountry).toUpperCase();
        if (country === null) { (unknown[typed] = unknown[typed] || []).push(line); issues.push(typed ? 'no_flag' : 'no_country'); }
        else if (typed !== country.toUpperCase()) notes.push({ line, kind: 'country', from: rawCountry, to: country });
        if (!name) issues.push('no_name');
        else if (!outfit.ink(outfit.shape(name))) issues.push('no_name');
        const badName = missingChars('outfit', name), badOrder = missingChars('rubik', order);
        if (badName.length) issues.push('name_chars');
        if (badOrder.length) issues.push('order_chars');
        if (!order) issues.push('no_order');
        rows.push({ name, country, bib, order, issues, badName, badOrder, line });
      });
      return { rows, notes, unknown };
    }

    // ------------------------------------------------------------- the PDF
    function decodeStream(s) {
      if (s instanceof L.PDFRawStream) return L.decodePDFRawStream(s).decode();
      if (s && typeof s.getUnencodedContents === 'function') return s.getUnencodedContents();
      throw new BibError('The design\u2019s page content could not be read.', 'unreadable');
    }

    async function loadDoc(bytes) {
      try {
        return await L.PDFDocument.load(bytes, { updateMetadata: false });
      } catch (e) {
        if (e instanceof BibError) throw e;
        if (/encrypt/i.test(String(e && e.message))) throw new BibError('This PDF is password-protected. Use the unprotected bib design.', 'encrypted');
        throw new BibError('This file could not be read as a PDF.', 'not_pdf');
      }
    }

    function pageLeaves(doc) {
      const leaves = [];
      const walk = (ref) => {
        const node = doc.context.lookup(ref);
        if (!(node instanceof L.PDFDict)) return;
        const kids = node.lookup(Name('Kids'));
        if (kids instanceof L.PDFArray) kids.asArray().forEach(walk);
        else leaves.push({ node, ref });
      };
      walk(doc.catalog.get(Name('Pages')));
      return leaves;
    }

    /**
     * The typefaces bundled with this page must match the glyphs the design embeds for '5245' and '9700':
     * same advance width, same outline box to within one font unit. Returns a list of problems (empty = match).
     */
    function fontCheck(ctx, res) {
      const msgs = [];
      const fonts = res.lookup(Name('Font'));
      if (!(fonts instanceof L.PDFDict)) return ['the design has no live text fonts to compare'];
      const num = (v) => { const o = v instanceof L.PDFRef ? ctx.lookup(v) : v; return o && o.asNumber ? o.asNumber() : NaN; };
      fonts.entries().forEach((entry) => {
        const fo = ctx.lookup(entry[1]);
        if (!(fo instanceof L.PDFDict)) return;
        const bf = fo.lookup(Name('BaseFont'));
        const base = bf && bf.decodeText ? bf.decodeText() : String(bf || '');
        const which = base.includes('Outfit') ? outfit : base.includes('Rubik') ? rubik : null;
        if (!which) return;
        const desc = fo.lookup(Name('FontDescriptor'));
        const file = desc instanceof L.PDFDict ? desc.lookup(Name('FontFile2')) : null;
        const widths = fo.lookup(Name('Widths')), first = num(fo.get(Name('FirstChar')));
        if (!file || !(widths instanceof L.PDFArray) || !Number.isFinite(first)) { msgs.push(base + ': its embedded font could not be read'); return; }
        let data, sub, font;
        try {
          data = decodeStream(file);
          sub = readTtf(data);
          font = hb.createFont(hb.createFace(hb.createBlob(data), 0));
        } catch (e) { msgs.push(base + ': its embedded font could not be read'); return; }
        widths.asArray().forEach((w, i) => {
          if (!(num(w) > 0)) return;                                   // code not used by the design
          const code = first + i, ch = String.fromCharCode(code);
          const g = sub.glyph(code), fg = which.shape(ch)[0];
          if (!g || !fg || !fg[0]) { msgs.push(base + ': glyph ' + JSON.stringify(ch) + ' not found'); return; }
          const b1 = pathBounds(font.glyphToJson(g)), b2 = which.boundsOf(fg[0]);
          const sameBox = (!b1 && !b2) || (b1 && b2 && b1.every((v, k) => Math.abs(v - b2[k]) <= 1));
          if (sub.advance(g) !== which.advanceOf(fg[0]) || !sameBox) msgs.push(base + ': glyph ' + JSON.stringify(ch) + ' differs from this page\u2019s font');
        });
      });
      return msgs;
    }

    /** Open the design and find everything the build needs. Throws BibError if it is not the approved design. */
    async function openTemplate(bytes, red) {
      const doc = await loadDoc(bytes), ctx = doc.context;
      const leaves = pageLeaves(doc);
      if (leaves.length !== 1) {
        throw new BibError('The bib design is a single page; this PDF has ' + leaves.length + '.', 'page_count');
      }
      const base = leaves[0].node;
      const cval = base.get(Name('Contents'));
      const cobj = cval instanceof L.PDFRef ? ctx.lookup(cval) : cval;
      if (!cobj) throw new BibError('This PDF page is empty.', 'unreadable');
      const streams = cobj instanceof L.PDFArray ? cobj.asArray().map((r) => ctx.lookup(r)) : [cobj];
      let src = concat(streams.map(decodeStream), latin1('\n'));

      let ins = parseContentStream(src);
      const hits = ins.filter((x) => x.op === 'rg' && x.operands.length === 3
        && x.operands.every((v, k) => typeof v === 'number' && Number(v.toFixed(3)) === C.BG_RGB[k]));
      if (hits.length !== 1) {
        throw new BibError('This is not the approved bib design: its red panel colour was found ' + hits.length
          + ' times instead of once.', 'not_template');
      }
      findBlocks(ins);                                       // validates before anything is changed
      if (red) {
        src = concat([src.subarray(0, hits[0].start), latin1(red.join(' ') + ' k'), src.subarray(hits[0].end)]);
        ins = parseContentStream(src);
      }
      const blocks = findBlocks(ins);

      const rval = base.get(Name('Resources'));
      if (!rval) throw new BibError('This is not the approved bib design (the page carries no resources of its own).', 'not_template');
      let res, resRef;
      if (rval instanceof L.PDFRef) { resRef = rval; res = ctx.lookup(rval); } else { res = rval; resRef = ctx.register(res); }
      const gs = res.lookup(Name('ExtGState'));
      if (!(gs instanceof L.PDFDict) || !gs.has(Name('GS0'))) {
        throw new BibError('This is not the approved bib design (its graphics state GS0 is missing).', 'not_template');
      }
      const box = base.lookup(Name('MediaBox'));
      const mb = box instanceof L.PDFArray ? box.asArray().map((v) => (v.asNumber ? v.asNumber() : NaN)) : [0, 0, NaN, NaN];
      return { doc, ctx, base, baseRef: leaves[0].ref, src, ins, blocks, res, resRef, fontProblems: () => fontCheck(ctx, res),
        width: mb[2] - mb[0], height: mb[3] - mb[1], heart: heartPolygon(ins, blocks) };
    }

    /** What the page shows about a design before building: size, heart outline, and whether it is the expected size. */
    async function inspectTemplate(bytes) {
      const t = await openTemplate(bytes, null);
      const sizeOk = Math.abs(t.width - 552.756) < 0.05 && Math.abs(t.height - 297.638) < 0.05;
      return { width: t.width, height: t.height, sizeOk, heart: t.heart, fontProblems: t.fontProblems() };
    }

    function collectGarbage(ctx) {
      const seen = new Set(), stack = [];
      const t = ctx.trailerInfo;
      [t.Root, t.Info, t.Encrypt, t.ID].forEach((o) => o && stack.push(o));
      while (stack.length) {
        const o = stack.pop();
        if (o instanceof L.PDFRef) {
          if (seen.has(o)) continue;
          seen.add(o);
          const v = ctx.lookup(o);
          if (v) stack.push(v);
        } else if (o instanceof L.PDFDict) { for (const e of o.entries()) stack.push(e[1]); }
        else if (o instanceof L.PDFArray) { for (const v of o.asArray()) stack.push(v); }
        else if (o instanceof L.PDFStream) stack.push(o.dict);
      }
      for (const e of ctx.enumerateIndirectObjects()) if (!seen.has(e[0])) ctx.delete(e[0]);
    }

    function formXObject(ctx, name) {
      const f = A.forms[name];
      const gs = {};
      Object.keys(f.extgstate).forEach((k) => { gs[k] = ctx.obj(f.extgstate[k]); });
      const dict = ctx.obj({ Type: 'XObject', Subtype: 'Form', BBox: f.bbox, Resources: { ExtGState: gs }, Filter: 'FlateDecode' });
      return ctx.register(L.PDFRawStream.of(dict, b64ToBytes(f.deflated)));
    }

    const text16 = (s) => L.PDFHexString.fromText(s);
    const bookmark = (r) => [r.bib, r.order].filter(Boolean).concat([r.name + ' - ' + r.country]).join('  ');

    /**
     * Build the print PDF. rows: [{name, country, bib, order}] (already cleaned, every country has a flag).
     * options: { red: ['0.04','1','1','0.11'] | null, onProgress(done, total) }
     */
    async function build(templateBytes, rows, options) {
      options = options || {};
      const red = options.red === undefined ? C.RED_CMYK : options.red;
      if (!rows.length) throw new BibError('There are no bibs to build.', 'no_rows');
      rows.forEach((r) => {
        if (!A.flags[r.country]) throw new BibError('No heart flag for ' + (r.country || 'a blank country') + ' yet.', 'no_flag');
      });
      const t = await openTemplate(templateBytes, red), ctx = t.ctx, ins = t.ins, src = t.src;
      const b = t.blocks.number, f = t.blocks.flag, c = t.blocks.corner;
      const NL = latin1('\n');
      const head = src.subarray(0, ins[b[0]].start);                       // everything before the big number
      const clip = src.subarray(ins[f[0]].start, ins[f[1]].end);           // q <heart> W n
      const mid = src.subarray(ins[f[2]].start, ins[c[0]].start);          // Q ... up to the corner number
      const tail = src.subarray(ins[c[1]].end);                            // everything after it

      t.res.delete(Name('Font'));                                          // all text is outlined
      const skip = new Set(['Contents', 'Parent', 'PieceInfo', 'LastModified', 'Resources', 'Type'].map(Name));
      const keep = t.base.entries().filter((e) => !skip.has(e[0]));
      const pagesRef = t.doc.catalog.get(Name('Pages'));
      const pageRefs = [], used = new Set();
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const nameBlock = ['1 1 1 rg', '/GS0 gs'].concat(nameOps(r.name).ops, ['f']).join('\n');
        const flag = A.flags[r.country];
        flag.forms.forEach((x) => used.add(x));
        const corner = (r.order || r.bib) ? cornerOps(r.order, r.bib) : [];
        const cornerBlock = corner.length ? ['q', '1 1 1 rg', '/GS0 gs'].concat(corner, ['f', 'Q']).join('\n') : '';
        const content = concat([head, latin1(nameBlock), clip, latin1(flag.ops), mid, latin1(cornerBlock), tail, new Uint8Array(0)], NL);
        const d = L.PDFDict.withContext(ctx);
        d.set(Name('Type'), Name('Page'));
        keep.forEach((e) => d.set(e[0], e[1] instanceof L.PDFArray ? ctx.obj(e[1].asArray()) : e[1]));
        d.set(Name('Parent'), pagesRef);
        d.set(Name('Resources'), t.resRef);
        d.set(Name('Contents'), ctx.register(ctx.flateStream(content)));
        pageRefs.push(ctx.register(d));
        if (options.onProgress && (i % 5 === 4 || i === rows.length - 1)) await options.onProgress(i + 1, rows.length);
      }
      if (used.size) {
        let xo = t.res.lookup(Name('XObject'));
        if (!(xo instanceof L.PDFDict)) { xo = ctx.obj({}); t.res.set(Name('XObject'), xo); }
        Array.from(used).sort().forEach((x) => xo.set(Name(x), formXObject(ctx, x)));
      }
      const pages = ctx.lookup(pagesRef);
      pages.set(Name('Kids'), ctx.obj(pageRefs));
      pages.set(Name('Count'), ctx.obj(pageRefs.length));

      t.doc.catalog.delete(Name('Metadata'));                              // stale Illustrator thumbnail of 5245
      const info = ctx.obj({});
      info.set(Name('Title'), text16('Ooredoo Fun Run 26 - Bibs'));
      info.set(Name('Creator'), text16('Fun Run BIB Design 2026 Final (variable data)'));
      ctx.trailerInfo.Info = ctx.register(info);

      const outline = ctx.nextRef(), items = rows.map(() => ctx.nextRef());
      rows.forEach((r, i) => {
        const it = ctx.obj({});
        it.set(Name('Title'), text16(bookmark(r)));
        it.set(Name('Parent'), outline);
        if (i > 0) it.set(Name('Prev'), items[i - 1]);
        if (i < rows.length - 1) it.set(Name('Next'), items[i + 1]);
        it.set(Name('Dest'), ctx.obj([pageRefs[i], Name('Fit')]));
        ctx.assign(items[i], it);
      });
      const root = ctx.obj({ Type: 'Outlines', Count: rows.length });
      root.set(Name('First'), items[0]);
      root.set(Name('Last'), items[items.length - 1]);
      ctx.assign(outline, root);
      t.doc.catalog.set(Name('Outlines'), outline);

      collectGarbage(ctx);                                                 // drop the old page, fonts, private app data
      return t.doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false });
    }

    /** The untouched design with only the red panel swapped: what every bib must match outside the three areas. */
    async function referencePdf(templateBytes, red) {
      const t = await openTemplate(templateBytes, red === undefined ? C.RED_CMYK : red);
      t.base.set(Name('Contents'), t.ctx.register(t.ctx.flateStream(t.src)));
      return t.doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false });
    }

    /** Checks that need no rendering: page count, no live fonts, no transparency group. */
    async function inspectOutput(bytes) {
      const doc = await loadDoc(bytes), ctx = doc.context;
      const leaves = pageLeaves(doc);
      let liveFonts = false, transparency = false;
      leaves.forEach((p) => {
        const res = p.node.lookup(Name('Resources'));
        if (res instanceof L.PDFDict && res.has(Name('Font'))) liveFonts = true;
      });
      for (const e of ctx.enumerateIndirectObjects()) {
        const o = e[1];
        if (o instanceof L.PDFDict && !(o instanceof L.PDFStream) && o.get(Name('S')) === Name('Transparency')) transparency = true;
      }
      return { pages: leaves.length, liveFonts, transparency };
    }

    return {
      assets: A, layout: C, countries: A.countries, palettes: A.palettes,
      nameOps, cornerOps, missingChars, cleanCountry, prepareRows,
      inspectTemplate, build, referencePdf, inspectOutput,
      /** For tests: the content stream of every page, decoded. */
      async pageContents(bytes) {
        const doc = await loadDoc(bytes);
        return pageLeaves(doc).map((p) => {
          const c = p.node.get(Name('Contents'));
          const o = c instanceof L.PDFRef ? doc.context.lookup(c) : c;
          const streams = o instanceof L.PDFArray ? o.asArray().map((r) => doc.context.lookup(r)) : [o];
          return concat(streams.map(decodeStream), latin1('\n'));
        });
      },
    };
  }

  // ----------------------------------------------------- checks on rendered pages
  // Areas a bib may differ from the design in (PDF points: x0, y0, x1, y1): name, heart, corner numbers.
  const ZONES = [[135, 135, 445, 225], [452, 160, 518, 202], [405, 226, 530, 262]];
  const HEART_CLIP = { x: 462, top: 200, w: 45, h: 38 };          // the part of the page the flag check looks at

  /** true where a pixel of a (w x h) render at `scale` px per point lies inside one of the three areas. */
  function zoneMask(w, h, pageHeight, scale) {
    const m = new Uint8Array(w * h);
    ZONES.forEach(([x0, y0, x1, y1]) => {
      const r0 = Math.max(0, Math.floor((pageHeight - y1) * scale)), r1 = Math.min(h - 1, Math.floor((pageHeight - y0) * scale));
      const c0 = Math.max(0, Math.floor(x0 * scale)), c1 = Math.min(w - 1, Math.floor(x1 * scale));
      for (let r = r0; r <= r1; r++) m.fill(1, r * w + c0, r * w + c1 + 1);
    });
    return m;
  }

  /** Count pixels that differ between two RGBA renders outside the three areas. */
  function diffOutside(a, b, mask) {
    let count = 0;
    for (let p = 0, i = 0; p < mask.length; p++, i += 4) {
      if (!mask[p] && (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2])) count++;
    }
    return count;
  }

  /** The inside of the heart at `scale` px per point, pulled in from the outline by about 1.2 pt. */
  function heartMask(poly, scale) {
    const w = Math.floor(HEART_CLIP.w * scale), h = Math.floor(HEART_CLIP.h * scale);
    let m = new Uint8Array(w * h);
    const pts = poly.map(([x, y]) => [(x - HEART_CLIP.x) * scale, (HEART_CLIP.top - y) * scale]);
    for (let r = 0; r < h; r++) {
      const yc = r + 0.5, xs = [];
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        if ((a[1] <= yc) !== (b[1] <= yc)) xs.push(a[0] + (yc - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = Math.max(0, Math.ceil(xs[k] - 0.5)), c1 = Math.min(w - 1, Math.floor(xs[k + 1] - 0.5));
        if (c1 >= c0) m.fill(1, r * w + c0, r * w + c1 + 1);
      }
    }
    for (let it = 0; it < Math.floor(1.2 * scale); it++) {
      const e = new Uint8Array(w * h);
      for (let r = 1; r < h - 1; r++) {
        for (let c = 1; c < w - 1; c++) {
          const p = r * w + c;
          if (m[p] && m[p - 1] && m[p + 1] && m[p - w] && m[p + w]) e[p] = 1;
        }
      }
      m = e;
    }
    return { mask: m, w, h };
  }

  /** Which country's colours the heart shows: the share of heart pixels within reach of each flag's palette. */
  function heartCountry(rgba, hm, palettes) {
    const names = Object.keys(palettes);
    const pal = names.map((c) => palettes[c].map((hx) => [1, 3, 5].map((k) => parseInt(hx.slice(k, k + 2), 16))));
    const hit = new Float64Array(names.length);
    let total = 0;
    for (let p = 0; p < hm.mask.length; p++) {
      if (!hm.mask[p]) continue;
      total++;
      const r = rgba[p * 4], g = rgba[p * 4 + 1], b = rgba[p * 4 + 2];
      for (let k = 0; k < pal.length; k++) {
        for (const col of pal[k]) {
          if (Math.abs(r - col[0]) + Math.abs(g - col[1]) + Math.abs(b - col[2]) <= 15) { hit[k]++; break; }
        }
      }
    }
    let best = 0;
    for (let k = 1; k < names.length; k++) if (hit[k] > hit[best]) best = k;
    return { country: names[best], share: total ? hit[best] / total : 0 };
  }

  return {
    createEngine, BibError, n, squash, stripAllWs, cleanName, splitBibDetails, parseSheet, parseCsv,
    parseContentStream, findBlocks, heartPolygon,
    ZONES, HEART_CLIP, zoneMask, diffOutside, heartMask, heartCountry,
  };
});
