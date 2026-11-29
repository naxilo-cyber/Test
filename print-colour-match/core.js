/* Print Colour Match engine.
 *
 * Reads every colour a print PDF paints with, matches them to the Ooredoo brand palette, and rewrites the ones
 * the user confirms to the CMYK build of the chosen material. A colour is changed by splicing the bytes of the
 * operator that sets it; every other byte of the content stays as it was.
 *
 * Nothing here touches the DOM, so the same file runs in the page and under Node (tools/test_core.mjs).
 * The content-stream lexer and the pdf-lib low-level calls started life in ../fun-run-bibs/core.js.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PrintColourMatch = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ------------------------------------------------------------------ helpers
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

  /** A problem the user can act on (bad file, unsupported structure). The message is shown as written. */
  class PcmError extends Error {
    constructor(message, code) { super(message); this.name = 'PcmError'; this.code = code || 'error'; }
  }

  /** A number for a content stream: at most four decimals, no trailing zeros. */
  function n(v) {
    let s = (Math.round(v * 10000) / 10000).toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
    if (s === '-0' || s === '') s = '0';
    return s;
  }

  function hashBytes(b) {                      // FNV-1a, 32 bit, plus the length
    let h = 0x811c9dc5;
    for (let i = 0; i < b.length; i++) { h ^= b[i]; h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(16) + ':' + b.length;
  }

  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

  // ------------------------------------------------------------------ brand palette (guideline p38)
  // ids are for code only; people are shown Pantone numbers.
  const PALETTE = [
    { id: 'red', name: 'Red', pantone: '2035', cmyk: [0, 97, 100, 0], rgb: [237, 28, 36], hex: '#ED1C24', group: 'Primary' },
    { id: 'white', name: 'White', pantone: '', cmyk: [0, 0, 0, 0], rgb: [255, 255, 255], hex: '#FFFFFF', group: 'Primary', neutral: true },
    { id: 'black', name: 'Black', pantone: 'Process Black', cmyk: [40, 40, 40, 100], rgb: [0, 0, 0], hex: '#000000', group: 'Secondary', neutral: true },
    { id: 'coral', name: 'Pantone 178', pantone: '178', cmyk: [0, 70, 58, 0], rgb: [255, 88, 93], hex: '#FF585D', group: 'Secondary' },
    { id: 'crimson', name: 'Pantone 711', pantone: '711', cmyk: [0, 97, 75, 0], rgb: [203, 44, 48], hex: '#CB2C30', group: 'Secondary' },
    { id: 'teal', name: 'Pantone 333', pantone: '333', cmyk: [60, 0, 35, 0], rgb: [60, 219, 192], hex: '#3CDBC0', group: 'Secondary' },
    { id: 'sage', name: 'Pantone 564', pantone: '564', cmyk: [49, 0, 28, 0], rgb: [134, 200, 188], hex: '#86C8BC', group: 'Secondary' },
    { id: 'pink', name: 'Pantone 212', pantone: '212', cmyk: [0, 78, 8, 0], rgb: [240, 78, 152], hex: '#F04E98', group: 'Secondary' },
    { id: 'blush', name: 'Pantone 2338', pantone: '2338', cmyk: [0, 49, 32, 0], rgb: [240, 148, 145], hex: '#F09491', group: 'Secondary' },
    { id: 'yellow', name: 'Pantone 109', pantone: '109', cmyk: [0, 9, 100, 0], rgb: [255, 209, 0], hex: '#FFD100', group: 'Secondary' },
    { id: 'gold', name: 'Pantone 7406', pantone: '7406', cmyk: [0, 20, 100, 2], rgb: [241, 196, 0], hex: '#F1C400', group: 'Secondary' },
    { id: 'blue', name: 'Pantone 2728', pantone: '2728', cmyk: [90, 68, 0, 0], rgb: [0, 71, 187], hex: '#0047BB', group: 'Secondary' },
    { id: 'navy', name: 'Pantone 2766', pantone: '2766', cmyk: [100, 100, 6, 60], rgb: [20, 27, 77], hex: '#141B4D', group: 'Secondary' },
  ];
  const BRAND = {};
  PALETTE.forEach((c) => { BRAND[c.id] = c; });

  /** Used only when the shared list cannot be reached. The live list is kept in the artifact's database. */
  const DEFAULT_MATERIALS = [
    { id: 'paper', name: 'Paper', order: 1, overrides: { red: [0, 100, 100, 0] } },
    { id: 'fabric', name: 'Fabric', order: 2, overrides: { red: [4, 100, 100, 11] } },
  ];

  function validCmyk(v) {
    return Array.isArray(v) && v.length === 4 && v.every((x) => typeof x === 'number' && isFinite(x) && x >= 0 && x <= 100);
  }

  /** The print code of one brand colour on one material: its own build if the material has one, else the guideline's. */
  function codeFor(material, colourId) {
    const o = material && material.overrides && material.overrides[colourId];
    if (validCmyk(o)) return { cmyk: o.slice(), source: 'material' };
    return { cmyk: BRAND[colourId].cmyk.slice(), source: 'guideline' };
  }

  const pct = (v) => { const r = Math.round(v * 10) / 10; return String(r); };
  const cmykLabel = (c) => 'C' + pct(c[0]) + ' M' + pct(c[1]) + ' Y' + pct(c[2]) + ' K' + pct(c[3]);

  // ------------------------------------------------------- content stream lexer
  const isWs = (c) => c === 0 || c === 9 || c === 10 || c === 12 || c === 13 || c === 32;
  const isDelim = (c) => c === 40 || c === 41 || c === 60 || c === 62 || c === 91 || c === 93 || c === 123 || c === 125 || c === 47 || c === 37;

  const OPERATORS = new Set(('b B b* B* BDC BI BMC BT BX c cm CS cs d d0 d1 Do DP EI EMC ET EX f F f* G g gs h i ID j J K k l m M MP n '
    + 'q Q re RG rg ri s S SC sc SCN scn sh T* Tc Td TD Tf Tj TJ TL Tm Tr Ts Tw Tz v w W W* y \' "').split(' '));

  /**
   * Walk a content stream, calling emit(op, operands, start, end) for each instruction with the byte range it
   * occupies (first operand to end of operator). Operands: number | {name} | {str} | array | {dict} | boolean | null.
   * An inline image arrives as op 'BI' with its dictionary as the only operand.
   * Returns a list of problems; a non-empty list means the stream must not be edited.
   */
  function lexContent(b, emit) {
    const len = b.length, problems = [];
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
      let depth = 1;
      const s = i;
      while (i < len) {
        const c = b[i++];
        if (c === 92) i++;
        else if (c === 40) depth++;
        else if (c === 41) { if (--depth === 0) break; }
      }
      if (depth) problems.push('unterminated string');
      return { str: b.subarray(s, i - 1) };
    }
    function hex() {
      const s = ++i;
      while (i < len && b[i] !== 62) i++;
      if (i >= len) problems.push('unterminated hex string');
      i++;
      return { str: b.subarray(s, i - 1) };
    }
    function Op(t) { this.t = t; }
    function object() {            // called with i on a non-whitespace byte; returns an Op for an operator
      const c = b[i];
      if (c === 40) return literal();
      if (c === 60) {
        if (b[i + 1] === 60) {
          i += 2;
          const d = {};
          for (;;) {
            skip();
            if (i >= len) { problems.push('unterminated dictionary'); break; }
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
          if (i >= len) { problems.push('unterminated array'); break; }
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
      if (c === 41 || c === 62 || c === 93 || c === 123 || c === 125) { i++; problems.push('stray delimiter'); return null; }
      const t = regular();
      if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) return parseFloat(t);
      if (t === 'true') return true;
      if (t === 'false') return false;
      if (t === 'null') return null;
      return new Op(t);
    }
    const texty = (c) => c === 9 || c === 10 || c === 13 || (c >= 32 && c < 127);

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
      if (v.t === 'BI') {          // inline image: key/value pairs, ID, raw data, EI
        const d = {};
        let ok = false;
        for (;;) {
          skip();
          if (i >= len) break;
          const k = object();
          if (k instanceof Op) { ok = k.t === 'ID'; break; }
          skip();
          if (i >= len) break;
          const val = object();
          if (val instanceof Op) break;
          if (k && typeof k === 'object' && 'name' in k) d[k.name] = val;
        }
        if (!ok) { problems.push('inline image without data'); break; }
        let j = i + 1, found = -1;                 // one whitespace byte follows ID
        for (; j + 1 < len; j++) {
          if (b[j] !== 69 || b[j + 1] !== 73 || !isWs(b[j - 1])) continue;
          if (j + 2 < len && !isWs(b[j + 2]) && !isDelim(b[j + 2])) continue;
          let good = true;                         // what follows must read like content, not image data
          for (let k = j + 2; k < Math.min(len, j + 18); k++) if (!texty(b[k])) { good = false; break; }
          if (good) { found = j; break; }
        }
        if (found < 0) { problems.push('inline image without end'); break; }
        i = end = found + 2;
        emit('BI', [{ dict: d }], at, end);
        operands = [];
        continue;
      }
      emit(v.t, operands, operands.length ? opStart : at, end);
      operands = [];
    }
    if (operands.length) problems.push('operands without an operator');
    return problems;
  }

  /** The instructions of a stream as a list (tests and small streams). */
  function parseContentStream(b) {
    const out = [];
    const problems = lexContent(b, (op, operands, start, end) => out.push({ op, operands, start, end }));
    out.problems = problems;
    return out;
  }

  // ------------------------------------------------------------------ colour maths
  /** Screen approximation of a CMYK build (for swatches only). */
  function cmykToRgb(c) {
    return [0, 1, 2].map((k) => Math.round(255 * (1 - clamp01(c[k])) * (1 - clamp01(c[3]))));
  }

  function labToRgb(lab, white) {
    const w = white && white.length === 3 ? white : [0.9642, 1, 0.8249];
    const fy = (lab[0] + 16) / 116, fx = fy + lab[1] / 500, fz = fy - lab[2] / 200;
    const g = (t) => (t > 6 / 29 ? t * t * t : 3 * (6 / 29) * (6 / 29) * (t - 4 / 29));
    const X = w[0] * g(fx), Y = w[1] * g(fy), Z = w[2] * g(fz);
    // Bradford D50 -> D65, then linear sRGB
    const x = 0.9555766 * X - 0.0230393 * Y + 0.0631636 * Z;
    const y = -0.0282895 * X + 1.0099416 * Y + 0.0210077 * Z;
    const z = 0.0122982 * X - 0.020483 * Y + 1.3299098 * Z;
    const lin = [3.2404542 * x - 1.5371385 * y - 0.4985314 * z, -0.969266 * x + 1.8760108 * y + 0.041556 * z,
      0.0556434 * x - 0.2040259 * y + 1.0572252 * z];
    return lin.map((v) => Math.round(255 * clamp01(v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055)));
  }

  const euclid = (a, b) => Math.sqrt(a.reduce((s, v, k) => s + (v - b[k]) * (v - b[k]), 0));
  const cheb = (a, b) => a.reduce((s, v, k) => Math.max(s, Math.abs(v - b[k])), 0);

  // ------------------------------------------------------------------ matching found colours to the palette
  const TECHNICAL = /(^|[^a-z])(cut\s?contour|cut|die|dieline|die\s?cut|kiss\s?cut|kiss|thru\s?cut|thru|crease|perf|perforation|white|varnish|foil|emboss|deboss|spot\s?uv|uv|registration|all|none)([^a-z]|$)/i;

  function pantoneOf(name) {
    for (const c of PALETTE) {
      if (/^\d+$/.test(c.pantone) && new RegExp('(^|[^0-9])' + c.pantone + '([^0-9]|$)').test(name)) return c;
    }
    if (/process\s*black/i.test(name)) return BRAND.black;
    return null;
  }

  /**
   * Decide, for every colour found in a file, which brand colour it is (if any) and whether to pre-tick it.
   * status: ok (already the code for this material) | change (a known brand form) | retag (right numbers but
   * colour-managed) | near (clearly closest to one brand colour) | maybe (close, ambiguous) | other |
   * locked (technical spot) | unsupported.
   */
  function classify(colours, materials, materialId) {
    const mat = materials.find((m) => m.id === materialId) || materials[0];
    const forms = PALETTE.map((c) => {
      const builds = [c.cmyk];
      materials.forEach((m) => { const b = codeFor(m, c.id).cmyk; if (!builds.some((x) => cheb(x, b) === 0)) builds.push(b); });
      return { c, target: codeFor(mat, c.id).cmyk, builds };
    });
    const tick = (c) => !c.neutral;

    function byCmyk(p, managed, capMaybe) {
      const ranked = forms.map((f) => ({ f, e: Math.min.apply(null, f.builds.map((b) => euclid(p, b))),
        x: Math.min.apply(null, f.builds.map((b) => cheb(p, b))) })).sort((a, b) => a.e - b.e);
      const exact = ranked.filter((r) => r.x <= 0.5);
      const top = ranked[0], next = ranked[1];
      if (exact.length === 1) {
        const f = exact[0].f;
        if (f.c.id === 'white') return { status: 'other', brand: null };
        if (capMaybe) return { status: 'maybe', brand: f.c.id };
        if (cheb(p, f.target) <= 0.5) return managed ? { status: 'retag', brand: f.c.id, ticked: tick(f.c) } : { status: 'ok', brand: f.c.id };
        return { status: 'change', brand: f.c.id, ticked: tick(f.c) };
      }
      if (exact.length > 1) return { status: 'maybe', brand: exact[0].f.c.id };
      if (top.f.c.neutral) return { status: 'other', brand: null };
      if (!capMaybe && top.e <= 8 && next.e >= top.e + 8) return { status: 'near', brand: top.f.c.id, ticked: true };
      if (top.e <= 16) return { status: 'maybe', brand: top.f.c.id };
      return { status: 'other', brand: null };
    }
    function byRgb(v, capMaybe) {
      const ranked = forms.map((f) => ({ f, e: euclid(v, f.c.rgb), x: cheb(v, f.c.rgb) })).sort((a, b) => a.e - b.e);
      const top = ranked[0], next = ranked[1];
      if (top.x <= 2) {
        if (top.f.c.id === 'white') return { status: 'other', brand: null };
        if (capMaybe) return { status: 'maybe', brand: top.f.c.id };
        return { status: 'change', brand: top.f.c.id, ticked: tick(top.f.c) };
      }
      if (top.f.c.neutral) return { status: 'other', brand: null };
      if (!capMaybe && top.e <= 24 && next.e >= top.e + 24) return { status: 'near', brand: top.f.c.id, ticked: true };
      if (top.e <= 60) return { status: 'maybe', brand: top.f.c.id };
      return { status: 'other', brand: null };
    }

    return colours.map((f) => {
      let r;
      if (!f.convertible) r = { status: 'unsupported', brand: null };
      else if (f.kind === 'cmyk') r = byCmyk(f.values.map((v) => v * 100), f.managed, false);
      else if (f.kind === 'rgb') r = byRgb(f.values.map((v) => Math.round(v * 255)), false);
      else if (f.kind === 'lab') r = byRgb(f.display, true);
      else if (f.kind === 'spot') {
        const name = f.spot.name;
        const p = pantoneOf(name);
        if (p) r = { status: 'change', brand: p.id, ticked: tick(p) };
        else if (TECHNICAL.test(name)) r = { status: 'locked', brand: null };
        else if (f.spot.full && f.spot.altKind === 'cmyk') r = byCmyk(f.spot.full.map((v) => v * 100), false, true);
        else if (f.spot.full && f.spot.altKind === 'rgb') r = byRgb(f.spot.full.map((v) => Math.round(v * 255)), true);
        else r = { status: 'other', brand: null };
      } else r = { status: 'other', brand: null };
      return { key: f.key, status: r.status, brand: r.brand || null, ticked: !!r.ticked, locked: r.status === 'locked' || r.status === 'unsupported' };
    });
  }

  /** Human label of a found colour. */
  function describe(f) {
    if (f.kind === 'cmyk') return cmykLabel(f.values.map((v) => v * 100)) + (f.managed ? ' (colour-managed)' : '');
    if (f.kind === 'rgb') return 'RGB ' + f.values.map((v) => Math.round(v * 255)).join(' / ') + (f.managed ? ' (colour-managed)' : '');
    if (f.kind === 'gray') return 'Greyscale, ' + pct((1 - f.values[0]) * 100) + '% black' + (f.managed ? ' (colour-managed)' : '');
    if (f.kind === 'lab') return 'Lab ' + f.values.map((v) => Math.round(v)).join(' / ');
    if (f.kind === 'spot') return 'Spot ink ' + f.spot.name + (f.values[0] < 0.9995 ? ', ' + pct(f.values[0] * 100) + '% tint' : '');
    if (f.kind === 'devn') return 'Ink mix ' + f.names.join(' + ');
    if (f.kind === 'pattern') return 'Pattern or gradient fill';
    if (f.kind === 'indexed') return 'Indexed colour';
    return 'Unknown colour space';
  }

  // ------------------------------------------------------------------ engine
  function createEngine(opts) {
    const L = opts.PDFLib;
    const Name = (s) => L.PDFName.of(s);
    const tick = opts.tick || (() => new Promise((res) => setTimeout(res, 0)));

    async function loadDoc(bytes) {
      try {
        return await L.PDFDocument.load(bytes, { updateMetadata: false, parseSpeed: L.ParseSpeeds.Fast });
      } catch (e) {
        if (/encrypt/i.test(String(e && e.message))) throw new PcmError('This PDF is password-protected. Remove the protection and try again.', 'encrypted');
        throw new PcmError('This file could not be read as a PDF.', 'not_pdf');
      }
    }

    /** One pass over a document. mode 'scan' only takes stock; mode 'convert' also collects byte edits. */
    function walk(doc, decisions) {
      const ctx = doc.context;
      const converting = !!decisions;
      const look = (v) => (v instanceof L.PDFRef ? ctx.lookup(v) : v);
      const nameOf = (v) => { v = look(v); return v instanceof L.PDFName ? v.decodeText() : null; };
      const numOf = (v) => { v = look(v); return v instanceof L.PDFNumber ? v.asNumber() : NaN; };
      const arr = (v) => { v = look(v); return v instanceof L.PDFArray ? v.asArray() : null; };
      const nums = (v) => { const a = arr(v); return a ? a.map(numOf) : null; };
      const dictOf = (v) => { v = look(v); return v instanceof L.PDFDict ? v : v instanceof L.PDFStream ? v.dict : null; };

      const inventory = new Map();          // key -> record
      const notes = {};                     // code -> count
      const noteSets = {};                  // code -> Set (things counted once)
      const spotImages = new Set();
      let refusal = null;
      const refuse = (code, message) => { if (!refusal) refusal = { code, message }; };
      const note = (code, id) => {
        if (id !== undefined) {
          const s = noteSets[code] || (noteSets[code] = new Set());
          if (s.has(id)) return;
          s.add(id);
        }
        notes[code] = (notes[code] || 0) + 1;
      };

      function decodeStream(s) {
        if (s instanceof L.PDFRawStream) return L.decodePDFRawStream(s).decode();
        if (s && typeof s.getUnencodedContents === 'function') return s.getUnencodedContents();
        throw new Error('not a stream');
      }

      // ---- functions (tint transforms)
      function makeFunction(obj, depth) {
        obj = look(obj);
        const d = dictOf(obj);
        if (!d || (depth || 0) > 4) return null;
        const type = numOf(d.get(Name('FunctionType')));
        const domain = nums(d.get(Name('Domain'))) || [0, 1];
        const range = nums(d.get(Name('Range')));
        const clampOut = (out) => (range ? out.map((v, k) => (range[2 * k] === undefined ? v : Math.min(range[2 * k + 1], Math.max(range[2 * k], v)))) : out);
        if (type === 2) {
          const c0 = nums(d.get(Name('C0'))) || [0], c1 = nums(d.get(Name('C1'))) || [1], N = numOf(d.get(Name('N')));
          return (inp) => clampOut(c0.map((a, k) => a + Math.pow(inp[0], isFinite(N) ? N : 1) * (c1[k] - a)));
        }
        if (type === 3) {
          const fns = (arr(d.get(Name('Functions'))) || []).map((f) => makeFunction(f, (depth || 0) + 1));
          const bounds = nums(d.get(Name('Bounds'))) || [], enc = nums(d.get(Name('Encode'))) || [];
          if (!fns.length || fns.some((f) => !f)) return null;
          return (inp) => {
            const x = Math.min(domain[1], Math.max(domain[0], inp[0]));
            let k = 0;
            while (k < bounds.length && x >= bounds[k]) k++;
            if (k >= fns.length) k = fns.length - 1;
            const lo = k ? bounds[k - 1] : domain[0], hi = k < bounds.length ? bounds[k] : domain[1];
            const e0 = enc[2 * k] === undefined ? 0 : enc[2 * k], e1 = enc[2 * k + 1] === undefined ? 1 : enc[2 * k + 1];
            return clampOut(fns[k]([hi === lo ? e0 : e0 + (x - lo) * (e1 - e0) / (hi - lo)]));
          };
        }
        if (type === 0 && obj instanceof L.PDFStream && range) {
          let data;
          try { data = decodeStream(obj); } catch (e) { return null; }
          const size = nums(d.get(Name('Size'))) || [], bps = numOf(d.get(Name('BitsPerSample')));
          if (size.length !== 1 || !(bps > 0)) return null;
          const m = range.length / 2, enc = nums(d.get(Name('Encode'))) || [0, size[0] - 1], dec = nums(d.get(Name('Decode'))) || range;
          const sample = (idx, k) => {
            let bit = (idx * m + k) * bps, v = 0;
            for (let q = 0; q < bps; q++, bit++) v = v * 2 + ((data[bit >> 3] >> (7 - (bit & 7))) & 1);
            return dec[2 * k] + v * (dec[2 * k + 1] - dec[2 * k]) / (Math.pow(2, bps) - 1);
          };
          return (inp) => {
            const x = Math.min(domain[1], Math.max(domain[0], inp[0]));
            const e = Math.min(size[0] - 1, Math.max(0, enc[0] + (x - domain[0]) * (enc[1] - enc[0]) / (domain[1] - domain[0] || 1)));
            const i0 = Math.floor(e), i1 = Math.min(size[0] - 1, i0 + 1), fr = e - i0;
            const out = [];
            for (let k = 0; k < m; k++) out.push(sample(i0, k) * (1 - fr) + sample(i1, k) * fr);
            return clampOut(out);
          };
        }
        if (type === 4 && obj instanceof L.PDFStream) {
          let prog;
          try { prog = parsePostScript(decodeStream(obj)); } catch (e) { return null; }
          return (inp) => { try { return clampOut(runPostScript(prog, inp.slice())); } catch (e) { return null; } };
        }
        return null;
      }

      // ---- colour spaces
      const spaceCache = new Map();
      const DEVICE = {
        DeviceGray: { kind: 'gray', n: 1, device: true }, DeviceRGB: { kind: 'rgb', n: 3, device: true },
        DeviceCMYK: { kind: 'cmyk', n: 4, device: true }, Pattern: { kind: 'pattern', n: 0 },
        G: { kind: 'gray', n: 1, device: true }, RGB: { kind: 'rgb', n: 3, device: true }, CMYK: { kind: 'cmyk', n: 4, device: true },
      };
      const UNKNOWN = { kind: 'unknown', n: -1 };

      function resolveSpace(v, depth) {
        v = look(v);
        if (v instanceof L.PDFName) return DEVICE[v.decodeText()] || UNKNOWN;
        if (!(v instanceof L.PDFArray) || (depth || 0) > 4) return UNKNOWN;
        if (spaceCache.has(v)) return spaceCache.get(v);
        const a = v.asArray(), type = nameOf(a[0]);
        let out = UNKNOWN;
        if (type === 'ICCBased') {
          const d = dictOf(a[1]), cnt = d ? numOf(d.get(Name('N'))) : NaN;
          out = cnt === 1 ? { kind: 'gray', n: 1, managed: true } : cnt === 3 ? { kind: 'rgb', n: 3, managed: true }
            : cnt === 4 ? { kind: 'cmyk', n: 4, managed: true } : UNKNOWN;
        } else if (type === 'CalGray') out = { kind: 'gray', n: 1, managed: true };
        else if (type === 'CalRGB') out = { kind: 'rgb', n: 3, managed: true };
        else if (type === 'Lab') {
          const d = dictOf(a[1]);
          out = { kind: 'lab', n: 3, white: d ? nums(d.get(Name('WhitePoint'))) : null };
        } else if (type === 'Separation') {
          const alt = resolveSpace(a[2], (depth || 0) + 1);
          out = { kind: 'spot', n: 1, name: nameOf(a[1]) || '?', alt, fn: makeFunction(a[3]) };
        } else if (type === 'DeviceN') {
          const names = (arr(a[1]) || []).map((x) => nameOf(x) || '?');
          out = { kind: 'devn', n: names.length, names };
        } else if (type === 'Indexed') out = { kind: 'indexed', n: 1, base: resolveSpace(a[1], (depth || 0) + 1) };
        else if (type === 'Pattern') out = { kind: 'pattern', n: 0, base: a.length > 1 ? resolveSpace(a[1], (depth || 0) + 1) : null };
        else if (DEVICE[type]) out = DEVICE[type];
        spaceCache.set(v, out);
        return out;
      }

      const resCat = (res, cat) => { const d = res ? look(res.get(Name(cat))) : null; return d instanceof L.PDFDict ? d : null; };

      function keyOf(sp, v) {
        const r = (x, m) => Math.round(x * m);
        if (sp.kind === 'cmyk') return 'cmyk' + (sp.managed ? '*' : '') + '|' + v.map((x) => r(x, 1000)).join(',');
        if (sp.kind === 'rgb') return 'rgb' + (sp.managed ? '*' : '') + '|' + v.map((x) => r(x, 255)).join(',');
        if (sp.kind === 'gray') return 'gray' + (sp.managed ? '*' : '') + '|' + r(v[0], 1000);
        if (sp.kind === 'lab') return 'lab|' + v.map((x) => Math.round(x)).join(',');
        if (sp.kind === 'spot') return 'spot|' + sp.name + '|' + r(v[0], 1000);
        if (sp.kind === 'devn') return 'devn|' + sp.names.join('+') + '|' + v.map((x) => r(x, 1000)).join(',');
        if (sp.kind === 'indexed') return 'indexed|' + Math.round(v[0] || 0);
        if (sp.kind === 'pattern') return 'pattern';
        return 'unknown';
      }
      const initialOf = (sp) => (sp.kind === 'cmyk' ? [0, 0, 0, 1] : sp.kind === 'spot' ? [1] : sp.kind === 'devn' ? sp.names.map(() => 1)
        : sp.n > 0 ? new Array(sp.n).fill(0) : []);

      function record(sp, v, key) {
        let rec = inventory.get(key);
        if (rec) return rec;
        rec = { key, kind: sp.kind, managed: !!sp.managed, values: v.slice(), sets: 0, paints: { fill: 0, stroke: 0 }, pages: new Set(),
          overprint: false, convertible: sp.kind === 'cmyk' || sp.kind === 'rgb' || sp.kind === 'gray' || sp.kind === 'lab' || sp.kind === 'spot' };
        if (sp.kind === 'cmyk') rec.display = cmykToRgb(v);
        else if (sp.kind === 'rgb') rec.display = v.map((x) => Math.round(clamp01(x) * 255));
        else if (sp.kind === 'gray') rec.display = [0, 1, 2].map(() => Math.round(clamp01(v[0]) * 255));
        else if (sp.kind === 'lab') rec.display = labToRgb(v, sp.white);
        else if (sp.kind === 'spot') {
          let full = null, at = null;
          try { full = sp.fn ? sp.fn([1]) : null; at = sp.fn ? sp.fn([clamp01(v[0])]) : null; } catch (e) { full = at = null; }
          const ak = sp.alt.kind;
          const toRgb = (x) => (!x ? [200, 200, 200] : ak === 'cmyk' ? cmykToRgb(x) : ak === 'rgb' ? x.map((y) => Math.round(clamp01(y) * 255))
            : ak === 'lab' ? labToRgb(x, sp.alt.white) : ak === 'gray' ? [0, 1, 2].map(() => Math.round(clamp01(x[0]) * 255)) : [200, 200, 200]);
          rec.spot = { name: sp.name, altKind: ak, full };
          rec.display = toRgb(at);
        } else { rec.display = [200, 200, 200]; if (sp.kind === 'devn') rec.names = sp.names; }
        inventory.set(key, rec);
        return rec;
      }

      // ---- one content stream
      const formMemo = new Map();           // PDFRef -> result
      const formActive = new Set();
      const csSeen = new Map();             // ColorSpace dict -> Map(name -> remaining references)
      const csDropped = new Map();          // ColorSpace dict -> Set(names whose selecting operator was replaced)
      const pageEdits = [];                 // per page: {bytes, edits} when converting
      const formEdits = new Map();          // PDFRef -> new bytes
      const hashes = { pages: [], forms: {} };
      let editCount = 0;

      const csCount = (dict, name, d) => {
        if (!dict) return;
        const m = csSeen.get(dict) || (csSeen.set(dict, new Map()), csSeen.get(dict));
        m.set(name, (m.get(name) || 0) + d);
      };

      function processContent(src, res, inForm, pageIndex) {
        const start0 = () => ({ sp: DEVICE.DeviceGray, spName: 'DeviceGray', csDict: null, key: 'gray|0', inh: false, diverged: false });
        const inh0 = () => ({ sp: null, spName: null, csDict: null, key: null, inh: true, diverged: false });
        let st = { fill: inForm ? inh0() : start0(), stroke: inForm ? inh0() : start0(), opFill: false, opStroke: false, tr: 0 };
        if (!inForm) { record(DEVICE.DeviceGray, [0], 'gray|0'); }
        const stack = [];
        const edits = [];
        const out = { inhFill: false, inhStroke: false, inhSpace: false, keys: new Set(), edits };
        let compat = 0, prev = null;       // prev: the previous instruction, when it was a replaced cs/CS

        const csRes = resCat(res, 'ColorSpace');
        if (csRes) {
          ['DefaultGray', 'DefaultRGB', 'DefaultCMYK'].forEach((k) => { if (csRes.has(Name(k))) note('default_space', csRes); });
        }

        function paint(ch) {
          const c = st[ch];
          if (c.inh) { out[ch === 'fill' ? 'inhFill' : 'inhStroke'] = true; return; }
          const rec = inventory.get(c.key);
          if (!rec) return;
          rec.paints[ch]++;
          rec.pages.add(pageIndex);
          out.keys.add(c.key);
          if (ch === 'fill' ? st.opFill : st.opStroke) rec.overprint = true;
          if (c.initial) note('initial_colour');   // painted straight after cs/CS: print RIPs use the space's initial colour, some viewers do not
        }

        /** A colour operator sets `key` in space sp. ins = {op, start, end}. */
        function setColour(ch, sp, spName, csDict, v, ins, kind) {   // kind: 'device' | 'cs' | 'sc'
          const cur = st[ch];
          const key = keyOf(sp, v);
          const rec = record(sp, v, key);
          rec.sets++;
          const next = { sp, spName, csDict, key, inh: false, diverged: false, initial: kind === 'cs' };
          let replaced = false;
          if (converting) {
            const target = rec.convertible ? decisions[key] : null;
            if (target) {
              const t = sp.kind === 'spot' ? clamp01(v[0]) : 1;
              const text = target.map((x) => n(x / 100 * t)).join(' ') + (ch === 'fill' ? ' k' : ' K');
              if (kind === 'sc' && prev && prev.ch === ch) prev.edit.text = '';     // "/CS1 cs 1 scn" -> one operator
              const edit = { start: ins.start, end: ins.end, text };
              edits.push(edit);
              editCount++;
              next.diverged = !(sp.kind === 'cmyk' && sp.device);
              replaced = true;
              if (kind === 'cs') {
                prev = { ch, edit };
                if (csDict) { const s = csDropped.get(csDict) || (csDropped.set(csDict, new Set()), csDropped.get(csDict)); s.add(spName); }
              }
            } else if (kind === 'sc' && cur.diverged) {
              // an earlier replacement left the live space as DeviceCMYK: select the original space again first
              edits.push({ start: ins.start, end: ins.start, text: L.PDFName.of(cur.spName).asString() + (ch === 'fill' ? ' cs ' : ' CS ') });
              csCount(cur.csDict, cur.spName, 1);
            }
          }
          if (kind === 'cs' && !replaced) csCount(csDict, spName, 1);
          if (kind !== 'cs' || !replaced) prev = null;
          st[ch] = next;
        }

        function handle(op, operands, start, end) {
          const ins = { start, end };
          const keepPrev = prev;
          prev = null;
          switch (op) {
            case 'q': stack.push(st); st = { fill: st.fill, stroke: st.stroke, opFill: st.opFill, opStroke: st.opStroke, tr: st.tr }; break;
            case 'Q': if (stack.length) st = stack.pop(); break;
            case 'g': case 'G': case 'rg': case 'RG': case 'k': case 'K': {
              const want = op === 'g' || op === 'G' ? 1 : op === 'rg' || op === 'RG' ? 3 : 4;
              if (operands.length !== want || operands.some((x) => typeof x !== 'number')) { refuse('bad_operands', 'a colour operator has the wrong number of values'); break; }
              const fam = want === 1 ? 'DeviceGray' : want === 3 ? 'DeviceRGB' : 'DeviceCMYK';
              setColour(op === op.toLowerCase() ? 'fill' : 'stroke', DEVICE[fam], fam, null, operands, ins, 'device');
              break;
            }
            case 'cs': case 'CS': {
              const ch = op === 'cs' ? 'fill' : 'stroke';
              const nm = operands.length === 1 && operands[0] && operands[0].name;
              if (!nm) { refuse('bad_operands', 'a colour-space operator has no name'); break; }
              let sp = DEVICE[nm] && nm.length > 4 ? DEVICE[nm] : null, dict = null;
              if (!sp) {
                dict = csRes;
                const raw = dict ? dict.get(Name(nm)) : null;
                sp = raw ? resolveSpace(raw) : UNKNOWN;
              }
              setColour(ch, sp, nm, dict, initialOf(sp), ins, 'cs');
              break;
            }
            case 'sc': case 'SC': case 'scn': case 'SCN': {
              const ch = op === op.toLowerCase() ? 'fill' : 'stroke';
              const cur = st[ch];
              if (cur.inh) { out.inhSpace = true; break; }
              const sp = cur.sp;
              const last = operands[operands.length - 1];
              const pat = last && typeof last === 'object' && 'name' in last ? last.name : null;
              const v = pat ? operands.slice(0, -1) : operands;
              if (v.some((x) => typeof x !== 'number')) { refuse('bad_operands', 'a colour operator has unreadable values'); break; }
              if (sp.kind === 'pattern') {
                const pd = pat ? dictOf((resCat(res, 'Pattern') || { get: () => null }).get(Name(pat))) : null;
                if (pd && numOf(pd.get(Name('PatternType'))) === 2) note('gradients'); else note('pattern_fills');
              } else if (sp.n >= 0 && v.length !== sp.n) { refuse('bad_operands', 'a colour operator has the wrong number of values'); break; }
              prev = keepPrev;
              setColour(ch, sp, cur.spName, cur.csDict, v, ins, 'sc');
              break;
            }
            case 'gs': {
              const nm = operands[0] && operands[0].name;
              const g = nm ? dictOf((resCat(res, 'ExtGState') || { get: () => null }).get(Name(nm))) : null;
              if (g) {
                const OP = look(g.get(Name('OP'))), opv = look(g.get(Name('op')));
                if (OP instanceof L.PDFBool) { st.opStroke = OP.asBoolean(); if (!(opv instanceof L.PDFBool)) st.opFill = OP.asBoolean(); }
                if (opv instanceof L.PDFBool) st.opFill = opv.asBoolean();
              }
              break;
            }
            case 'f': case 'F': case 'f*': paint('fill'); break;
            case 'S': case 's': paint('stroke'); break;
            case 'B': case 'B*': case 'b': case 'b*': paint('fill'); paint('stroke'); break;
            case 'Tr': if (typeof operands[0] === 'number') st.tr = operands[0]; break;
            case 'Tj': case 'TJ': case "'": case '"': {
              const m = st.tr % 4;
              if (m === 0 || m === 2) paint('fill');
              if (m === 1 || m === 2) paint('stroke');
              if (st.tr === 3 || st.tr === 7) note('invisible_text');
              break;
            }
            case 'Tf': {
              const nm = operands[0] && operands[0].name;
              const f = nm ? dictOf((resCat(res, 'Font') || { get: () => null }).get(Name(nm))) : null;
              if (f && nameOf(f.get(Name('Subtype'))) === 'Type3') note('type3', f);
              break;
            }
            case 'sh': note('gradients'); break;
            case 'BI': {
              const d = operands[0].dict;
              note('images');
              if (d.IM === true || d.ImageMask === true) paint('fill');
              break;
            }
            case 'Do': {
              const nm = operands[0] && operands[0].name;
              const xd = resCat(res, 'XObject');
              const raw = nm && xd ? xd.get(Name(nm)) : null;
              const xo = look(raw);
              if (!(xo instanceof L.PDFStream)) break;
              const sub = nameOf(xo.dict.get(Name('Subtype')));
              if (sub === 'Image') {
                note('images', xo);
                const mask = look(xo.dict.get(Name('ImageMask')));
                if (mask instanceof L.PDFBool && mask.asBoolean()) paint('fill');
                else {
                  const isp = resolveSpace(xo.dict.get(Name('ColorSpace')));
                  const base = isp.kind === 'indexed' ? isp.base : isp;
                  if (base && base.kind === 'spot') spotImages.add(base.name);
                  if (base && base.kind === 'devn') base.names.forEach((x) => spotImages.add(x));
                }
              } else if (sub === 'Form') {
                const r = processForm(raw, xo, res, pageIndex);
                if (r) {
                  if (r.inhFill) paint('fill');
                  if (r.inhStroke) paint('stroke');
                  if (r.inhSpace) refuse('form_inherits_space', 'a reusable object relies on the colour space of the page that places it');
                  r.keys.forEach((k) => { const rec = inventory.get(k); if (rec) rec.pages.add(pageIndex); out.keys.add(k); });
                }
              }
              break;
            }
            case 'BX': compat++; break;
            case 'EX': compat = Math.max(0, compat - 1); break;
            case 'ID': case 'EI': refuse('bad_stream', 'an inline image is malformed'); break;
            default:
              if (!OPERATORS.has(op) && !compat) refuse('bad_stream', 'the page content has an instruction this tool does not know ("' + op.slice(0, 12) + '")');
          }
        }

        const problems = lexContent(src, handle);
        if (problems.length) refuse('bad_stream', 'the page content could not be read cleanly (' + problems[0] + ')');
        return out;
      }

      function processForm(raw, stream, callerRes, pageIndex) {
        const id = raw instanceof L.PDFRef ? raw : stream;
        const own = stream.dict.get(Name('Resources'));
        const res = own ? dictOf(own) : callerRes;
        if (formMemo.has(id)) {
          const m = formMemo.get(id);
          if (!own && m.res !== res) refuse('form_shared_resources', 'a reusable object without its own resources is placed on pages with different resources');
          return m;
        }
        if (formActive.has(id)) return null;
        let bytes;
        try { bytes = decodeStream(stream); } catch (e) { refuse('undecodable', 'part of the artwork is stored in a way this tool cannot decode'); return null; }
        const group = dictOf(stream.dict.get(Name('Group')));
        if (group && resolveSpace(group.get(Name('CS'))).kind === 'rgb') note('rgb_group', stream);
        formActive.add(id);
        const r = processContent(bytes, res, true, pageIndex);
        formActive.delete(id);
        r.res = res;
        formMemo.set(id, r);
        const num = raw instanceof L.PDFRef ? raw.objectNumber : null;
        if (converting && r.edits.length) {
          const nb = applyEdits(bytes, r.edits);
          formEdits.set(id, { stream, bytes: nb });
          if (num !== null) hashes.forms[num] = hashBytes(nb);
        } else if (num !== null) hashes.forms[num] = hashBytes(bytes);
        return r;
      }

      // ---- pages
      function pageLeaves() {
        const leaves = [], seen = new Set();
        const go = (ref, inherited) => {
          if (ref instanceof L.PDFRef) { if (seen.has(ref)) return; seen.add(ref); }
          const node = look(ref);
          if (!(node instanceof L.PDFDict)) return;
          const own = node.get(Name('Resources'));
          const res = own ? dictOf(own) : inherited;
          const kids = look(node.get(Name('Kids')));
          if (kids instanceof L.PDFArray) kids.asArray().forEach((k) => go(k, res));
          else leaves.push({ node, res });
        };
        go(doc.catalog.get(Name('Pages')), null);
        return leaves;
      }

      const leaves = pageLeaves();

      async function run(onProgress) {
        for (let p = 0; p < leaves.length; p++) {
          const leaf = leaves[p];
          const cobj = look(leaf.node.get(Name('Contents')));
          const streams = cobj instanceof L.PDFArray ? cobj.asArray().map(look) : cobj ? [cobj] : [];
          let src = null;
          try { src = concat(streams.map(decodeStream), latin1('\n')); } catch (e) { refuse('undecodable', 'a page is stored in a way this tool cannot decode'); }
          const group = dictOf(leaf.node.get(Name('Group')));
          if (group && resolveSpace(group.get(Name('CS'))).kind === 'rgb') note('rgb_group', leaf.node);
          const annots = arr(leaf.node.get(Name('Annots')));
          if (annots) annots.forEach((a) => { const d = dictOf(a); if (d && d.has(Name('AP'))) note('annotations'); });
          const pi = dictOf(leaf.node.get(Name('PieceInfo')));
          if (pi && pi.has(Name('Illustrator'))) note('illustrator', 'doc');
          if (src) {
            const r = processContent(src, leaf.res, false, p + 1);
            if (r.inhSpace) refuse('bad_stream', 'a page sets a colour before choosing a colour space');
            if (converting && r.edits.length) {
              const nb = applyEdits(src, r.edits);
              pageEdits[p] = nb;
              hashes.pages.push(hashBytes(nb));
            } else hashes.pages.push(hashBytes(src));
          } else hashes.pages.push('none');
          if (onProgress) onProgress(p + 1, leaves.length);
          if ((p & 7) === 7) await tick();
        }
        const cat = doc.catalog;
        const ocp = dictOf(cat.get(Name('OCProperties')));
        const ocd = ocp ? dictOf(ocp.get(Name('D'))) : null;
        const off = ocd ? arr(ocd.get(Name('OFF'))) : null;
        if (off && off.length) note('hidden_layers', 'doc');
        if (spotImages.size) notes.spot_images = spotImages.size;
      }

      return {
        run, leaves, inventory, notes, spotImages, hashes, pageEdits, formEdits, csSeen, csDropped, resolveSpace, look,
        get refusal() { return refusal; }, get editCount() { return editCount; },
      };
    }

    function applyEdits(src, edits) {
      const sorted = edits.slice().sort((a, b) => a.start - b.start || a.end - b.end);
      const parts = [];
      let at = 0;
      sorted.forEach((e) => {
        parts.push(src.subarray(at, e.start));
        if (e.text) parts.push(latin1(e.text));
        at = e.end;
      });
      parts.push(src.subarray(at));
      return concat(parts);
    }

    function summarise(doc, bytes, w) {
      const colours = Array.from(w.inventory.values()).filter((r) => r.paints.fill + r.paints.stroke > 0 && r.kind !== 'pattern')
        .map((r) => Object.assign({}, r, { pages: Array.from(r.pages).sort((a, b) => a - b), label: describe(r) }));
      const h = doc.context.header || {};
      return {
        pageCount: w.leaves.length, size: bytes.length, version: (h.major || '1') + '.' + (h.minor || '7'),
        colours, notes: Object.assign({}, w.notes), spotImages: Array.from(w.spotImages), refusal: w.refusal, hashes: w.hashes,
      };
    }

    /** Take stock of a PDF: the colours it paints with, what cannot be changed, and whether it can be converted at all. */
    async function scan(bytes, onProgress) {
      const doc = await loadDoc(bytes);
      const w = walk(doc, null);
      if (!w.leaves.length) throw new PcmError('This file has no pages that can be read. It may be damaged or cut short.', 'not_pdf');
      await w.run(onProgress);
      return summarise(doc, bytes, w);
    }

    function targetKey(rec, target) {
      const t = rec.kind === 'spot' ? clamp01(rec.values[0]) : 1;
      return 'cmyk|' + target.map((x) => Math.round(parseFloat(n(x / 100 * t)) * 1000)).join(',');
    }

    /**
     * Rewrite the chosen colours. decisions: { colourKey: [c, m, y, k] } with the full-strength build in percent
     * (spot tints are scaled). options.hygiene = false keeps Illustrator's private data and skips clean-up
     * (used for the preview variant). Returns { bytes, changed, expected, report } or throws PcmError.
     */
    async function convert(bytes, decisions, options) {
      options = options || {};
      const before = options.before || await scan(bytes);
      if (before.refusal) throw new PcmError('This file was left alone: ' + before.refusal.message + '.', before.refusal.code);
      const want = {};
      Object.keys(decisions).forEach((k) => { if (validCmyk(decisions[k])) want[k] = decisions[k]; });
      // a spot whose every painted tint is going to the same build: its "select this ink" operator goes too
      const bySpot = {};
      before.colours.forEach((c) => { if (c.kind === 'spot') (bySpot[c.spot.name] = bySpot[c.spot.name] || []).push(c); });
      Object.keys(bySpot).forEach((name) => {
        const list = bySpot[name], first = want[list[0].key];
        if (first && list.every((c) => want[c.key] && cheb(want[c.key], first) === 0)) {
          const full = 'spot|' + name + '|1000';
          if (!want[full]) want[full] = first;
        }
      });

      const doc = await loadDoc(bytes), ctx = doc.context;
      const w = walk(doc, want);
      await w.run(options.onProgress);
      if (w.refusal) throw new PcmError('This file was left alone: ' + w.refusal.message + '.', w.refusal.code);

      // what the output must paint with, for verify()
      const expected = {};
      before.colours.forEach((c) => {
        const k = want[c.key] ? targetKey(c, want[c.key]) : c.key;
        const e = expected[k] || (expected[k] = { fill: 0, stroke: 0 });
        e.fill += c.paints.fill; e.stroke += c.paints.stroke;
      });

      const report = { changed: w.editCount, spotsRemoved: [], illustratorRemoved: false, cleaned: false, version: before.version };
      if (!w.editCount) return { bytes: null, changed: 0, expected, hashes: w.hashes, report, before };

      w.leaves.forEach((leaf, p) => {
        if (w.pageEdits[p]) leaf.node.set(Name('Contents'), ctx.register(ctx.flateStream(w.pageEdits[p])));
      });
      w.formEdits.forEach((f) => {
        const packed = ctx.flateStream(f.bytes);
        f.stream.dict.set(Name('Filter'), Name('FlateDecode'));
        f.stream.dict.delete(Name('DecodeParms'));
        f.stream.dict.delete(Name('DL'));
        f.stream.contents = packed.contents;
      });

      if (options.hygiene !== false) {
        // a spot ink nobody selects any more leaves the resources, so its plate disappears
        const unwalked = before.notes.pattern_fills || before.notes.type3 || before.notes.annotations;
        if (!unwalked) {
          w.csDropped.forEach((names, dict) => {
            const left = w.csSeen.get(dict) || new Map();
            names.forEach((nm) => {
              if (left.get(nm)) return;
              const sp = w.resolveSpace(dict.get(Name(nm)));
              if (sp.kind !== 'spot') return;
              dict.delete(Name(nm));
              if (report.spotsRemoved.indexOf(sp.name) < 0) report.spotsRemoved.push(sp.name);
            });
          });
        }
        // Illustrator keeps a private copy of the artwork and would reopen that, with the old colours
        w.leaves.forEach((leaf) => {
          const pi = w.look(leaf.node.get(Name('PieceInfo')));
          if (pi instanceof L.PDFDict && pi.has(Name('Illustrator'))) {
            pi.delete(Name('Illustrator'));
            report.illustratorRemoved = true;
            if (!pi.entries().length) leaf.node.delete(Name('PieceInfo'));
          }
          if (leaf.node.has(Name('Thumb'))) leaf.node.delete(Name('Thumb'));
        });
        let invalid = false;
        for (const e of ctx.enumerateIndirectObjects()) if (e[1] instanceof L.PDFInvalidObject) { invalid = true; break; }
        if (!invalid) { collectGarbage(ctx); report.cleaned = true; }
      }

      const h = ctx.header || {};
      const major = parseInt(h.major, 10) || 1, minor = parseInt(h.minor, 10);
      const old = major === 1 && isFinite(minor) && minor < 5;
      const out = await doc.save({ useObjectStreams: !old, addDefaultPage: false, updateFieldAppearances: false, objectsPerTick: 1500 });
      // pdf-lib always writes "%PDF-1.7": put the file's own version back (same length, so nothing moves)
      if (out[0] === 37 && out[4] === 45 && out[6] === 46 && isFinite(minor) && minor >= 0 && minor <= 9 && major >= 1 && major <= 2) {
        out[5] = 48 + major; out[7] = 48 + minor;
      }
      report.plainXref = old;
      return { bytes: out, changed: w.editCount, expected, hashes: w.hashes, report, before };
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

    /**
     * Independent of the edit list: read the converted file from scratch and compare what it paints with against
     * what the original painted with. Every colour that was not chosen must be painted exactly as often as before.
     */
    async function verify(result) {
      const problems = [];
      let after;
      try { after = await scan(result.bytes); } catch (e) { return { ok: false, problems: ['the converted file could not be read back'] }; }
      if (after.refusal) problems.push('the converted file no longer reads cleanly: ' + after.refusal.message);
      if (after.pageCount !== result.before.pageCount) problems.push('the page count changed');
      const got = {};
      after.colours.forEach((c) => { got[c.key] = c.paints; });
      const keys = new Set(Object.keys(got).concat(Object.keys(result.expected)));
      keys.forEach((k) => {
        const a = got[k] || { fill: 0, stroke: 0 }, e = result.expected[k] || { fill: 0, stroke: 0 };
        if (a.fill !== e.fill || a.stroke !== e.stroke) problems.push('colour ' + k + ' is used ' + (a.fill + a.stroke) + ' times, expected ' + (e.fill + e.stroke));
      });
      result.hashes.pages.forEach((h, p) => { if (after.hashes.pages[p] !== h) problems.push('page ' + (p + 1) + ' content differs from what was written'); });
      Object.keys(result.hashes.forms).forEach((k) => {
        if (after.hashes.forms[k] !== undefined && after.hashes.forms[k] !== result.hashes.forms[k]) problems.push('a reusable object differs from what was written');
      });
      return { ok: !problems.length, problems, after };
    }

    return { scan, convert, verify };
  }

  // ------------------------------------------------------------------ PostScript calculator (function type 4)
  function parsePostScript(bytes) {
    let text = '';
    for (let i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes[i]);
    const toks = text.replace(/%[^\n\r]*/g, ' ').replace(/([{}])/g, ' $1 ').split(/\s+/).filter(Boolean);
    let i = 0;
    const block = () => {
      const out = [];
      while (i < toks.length) {
        const t = toks[i++];
        if (t === '{') out.push(block());
        else if (t === '}') return out;
        else out.push(/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t) ? parseFloat(t) : t);
      }
      return out;
    };
    const top = block();
    return top.length === 1 && Array.isArray(top[0]) ? top[0] : top;
  }

  function runPostScript(prog, stack) {
    const pop = () => { if (!stack.length) throw new Error('underflow'); return stack.pop(); };
    const bin = (f) => { const b = pop(), a = pop(); stack.push(f(a, b)); };
    const un = (f) => stack.push(f(pop()));
    const rad = Math.PI / 180;
    let steps = 0;
    (function exec(p) {
      for (let i = 0; i < p.length; i++) {
        if (++steps > 20000) throw new Error('too long');
        const t = p[i];
        if (typeof t === 'number' || Array.isArray(t)) { stack.push(t); continue; }
        switch (t) {
          case 'add': bin((a, b) => a + b); break;
          case 'sub': bin((a, b) => a - b); break;
          case 'mul': bin((a, b) => a * b); break;
          case 'div': bin((a, b) => a / b); break;
          case 'idiv': bin((a, b) => Math.trunc(a / b)); break;
          case 'mod': bin((a, b) => a % b); break;
          case 'exp': bin((a, b) => Math.pow(a, b)); break;
          case 'atan': bin((a, b) => { const d = Math.atan2(a, b) / rad; return d < 0 ? d + 360 : d; }); break;
          case 'neg': un((a) => -a); break;
          case 'abs': un(Math.abs); break;
          case 'ceiling': un(Math.ceil); break;
          case 'floor': un(Math.floor); break;
          case 'round': un(Math.round); break;
          case 'truncate': case 'cvi': un(Math.trunc); break;
          case 'cvr': break;
          case 'sqrt': un(Math.sqrt); break;
          case 'sin': un((a) => Math.sin(a * rad)); break;
          case 'cos': un((a) => Math.cos(a * rad)); break;
          case 'ln': un(Math.log); break;
          case 'log': un((a) => Math.log(a) / Math.LN10); break;
          case 'eq': bin((a, b) => a === b); break;
          case 'ne': bin((a, b) => a !== b); break;
          case 'gt': bin((a, b) => a > b); break;
          case 'ge': bin((a, b) => a >= b); break;
          case 'lt': bin((a, b) => a < b); break;
          case 'le': bin((a, b) => a <= b); break;
          case 'and': bin((a, b) => (typeof a === 'boolean' ? a && b : a & b)); break;
          case 'or': bin((a, b) => (typeof a === 'boolean' ? a || b : a | b)); break;
          case 'xor': bin((a, b) => (typeof a === 'boolean' ? a !== b : a ^ b)); break;
          case 'not': un((a) => (typeof a === 'boolean' ? !a : ~a)); break;
          case 'bitshift': bin((a, b) => (b >= 0 ? a << b : a >> -b)); break;
          case 'true': stack.push(true); break;
          case 'false': stack.push(false); break;
          case 'pop': pop(); break;
          case 'dup': { const a = pop(); stack.push(a, a); break; }
          case 'exch': { const b = pop(), a = pop(); stack.push(b, a); break; }
          case 'copy': { const c = pop(); if (c > stack.length) throw new Error('underflow'); stack.push.apply(stack, stack.slice(stack.length - c)); break; }
          case 'index': { const k = pop(); if (k >= stack.length) throw new Error('underflow'); stack.push(stack[stack.length - 1 - k]); break; }
          case 'roll': {
            let j = pop(); const c = pop();
            if (c > stack.length || c < 0) throw new Error('underflow');
            if (c) { const part = stack.splice(stack.length - c, c); j = ((j % c) + c) % c; stack.push.apply(stack, part.slice(c - j).concat(part.slice(0, c - j))); }
            break;
          }
          case 'if': { const body = pop(), cond = pop(); if (cond) exec(body); break; }
          case 'ifelse': { const b2 = pop(), b1 = pop(), cond = pop(); exec(cond ? b1 : b2); break; }
          default: throw new Error('unknown operator ' + t);
        }
      }
    })(prog);
    if (stack.some((v) => typeof v !== 'number' || !isFinite(v))) throw new Error('bad result');
    return stack;
  }

  return {
    PALETTE, BRAND, DEFAULT_MATERIALS, PcmError, codeFor, validCmyk, cmykLabel, pct, classify, describe, createEngine,
    parseContentStream, lexContent, cmykToRgb, labToRgb, latin1, concat, n, hashBytes, parsePostScript, runPostScript,
  };
});
