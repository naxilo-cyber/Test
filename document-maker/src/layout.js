/* Document Maker - page layouts for the Dispatch Request, the Handover Sheet and the Memo.
   One layout feeds both the on-screen preview (SVG) and the PDF (jsPDF), so what you see is what prints.
   All positions are in millimetres from the top-left corner of the page; text y values are baselines. */
(function (global) {
  'use strict';

  var PT = 25.4 / 72;                        // millimetres per point
  var PAPER = { a4: [210, 297], letter: [215.9, 279.4] };
  var CAP = { reg: 0.7, bold: 0.7, head: 0.709 };   // cap height / font size, read from the fonts
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September',
    'October', 'November', 'December'];

  // ---- dates: "2026-11-24" -> 24th November 2026
  function ordinal(n) {
    var v = n % 100;
    if (v >= 11 && v <= 13) return 'th';
    return { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th';
  }
  function dateParts(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    if (!m) return null;
    var d = +m[3];
    return { day: String(d), suf: ordinal(d), rest: ' ' + MONTHS[+m[2] - 1] + ' ' + m[1] };
  }
  function formatDate(iso) {
    var p = dateParts(iso);
    return p ? p.day + p.suf + p.rest : '';
  }

  // ---- text segments: [{s}, {date}, {blank: mm}]. An empty value prints as a line to write on.
  function seg(main, tail) {   // a value, or a blank to write on followed by the tail
    main = (main || '').trim();
    var out = main ? [{ s: main }] : (tail ? [{ blank: 42 }] : []);
    if (tail) out.push({ s: tail });
    return out;
  }
  function textSeg(v) { v = (v || '').trim(); return v ? [{ s: v }] : []; }
  function dateSeg(v) { return dateParts(v) ? [{ date: v }] : []; }
  function joinText() {   // "Name, Designation" from the parts that are filled in
    return Array.prototype.slice.call(arguments).map(function (v) { return (v || '').trim(); }).filter(Boolean).join(', ');
  }

  /* builder(paper, measure, margin) -> the page-making toolkit every layout shares.
     measure(text, font, sizePt) gives the text width in mm; font is 'reg', 'bold' or 'head'.
     ops: {t:'text', x, y, s, font, size, color} | {t:'rect', x, y, w, h, r, fill | stroke, lw}
          {t:'line', x1, y1, x2, y2, lw, color} | {t:'image', x, y, w, h, src} | {t:'logo', x, y, w}
          {t:'circle', cx, cy, r, fill} */
  function builder(paper, measure, margin) {
    var size = PAPER[paper] || PAPER.a4;
    var B = { W: size[0], H: size[1], pages: [], ops: [], y: 0, onPage: null };
    B.X0 = margin; B.X1 = B.W - margin; B.CW = B.X1 - B.X0; B.BOTTOM = B.H - 20;
    B.BAR_H = 9; B.INSET = 3.5;

    B.add = function (op) { B.ops.push(op); };
    B.cap = function (font, pt) { return CAP[font] * pt * PT; };
    B.text = function (x, yy, s, font, pt, color) {
      var lead = /^\s+/.exec(s || '');      // leading spaces become a shift, so no renderer can collapse them
      if (lead) { x += measure(lead[0], font, pt); s = s.slice(lead[0].length); }
      if (s) B.add({ t: 'text', x: x, y: yy, s: s, font: font, size: pt, color: color || 'black' });
      return x + (s ? measure(s, font, pt) : 0);
    };
    B.textAt = function (x, yy, s, font, pt, color, align) {   // align 'right' ends the text at x, 'center' centres it
      var w = measure(s, font, pt);
      return B.text(align === 'right' ? x - w : align === 'center' ? x - w / 2 : x, yy, s, font, pt, color);
    };
    B.rule = function (x1, x2, yy, lw) { B.add({ t: 'line', x1: x1, y1: yy, x2: x2, y2: yy, lw: lw || 0.5, color: 'black' }); };
    B.newPage = function () {
      if (B.ops.length) B.pages.push(B.ops);
      B.ops = []; B.y = 20;
      if (B.onPage && B.pages.length) B.onPage(B.pages.length + 1);
    };
    B.fits = function (h) { return B.y + h <= B.BOTTOM; };
    B.ensure = function (h) { if (!B.fits(h)) B.newPage(); };
    B.textWidth = function (s, pt) { return measure(s, 'head', pt); };
    B.dry = function (fn) { var saved = B.ops; B.ops = []; try { return fn(); } finally { B.ops = saved; } };

    // A date as three runs, the ordinal raised and smaller.
    B.dateWidth = function (iso, font, pt) {
      var p = dateParts(iso);
      return measure(p.day, font, pt) + measure(p.suf, font, pt * 0.62) + measure(p.rest, font, pt);
    };
    B.drawDate = function (x, yy, iso, font, pt, color) {
      var p = dateParts(iso);
      x = B.text(x, yy, p.day, font, pt, color);
      x = B.text(x + 0.1, yy - pt * PT * 0.33, p.suf, font, pt * 0.62, color);
      return B.text(x, yy, p.rest, font, pt, color);
    };

    /* Break segments into lines. The first line starts at x, later lines at indent. Returns lines of pieces:
       {k:'text', x, s} | {k:'date', x, iso} | {k:'blank', x, x2}. */
    B.wrap = function (segs, x, indent, maxX, font, pt, blankLen) {
      if (!segs.length) segs = [{ blank: blankLen || 40 }];
      var tokens = [];
      segs.forEach(function (sg) {
        if (sg.blank) tokens.push({ blank: true, w: Math.max(4, Math.min(sg.blank, maxX - indent)) });
        else if (sg.date) tokens.push({ date: sg.date, w: B.dateWidth(sg.date, font, pt) });
        else (sg.s.match(/\S+\s*|\s+/g) || []).forEach(function (word) {
          var w = measure(word.replace(/\s+$/, ''), font, pt);
          if (w <= maxX - indent) return tokens.push({ s: word, w: w });
          var chunk = '';                                     // a word longer than the measure: break it
          word.split('').forEach(function (ch) {
            if (chunk && measure(chunk + ch, font, pt) > maxX - indent) {
              tokens.push({ s: chunk, w: measure(chunk, font, pt) });
              chunk = '';
            }
            chunk += ch;
          });
          if (chunk) tokens.push({ s: chunk, w: measure(chunk.replace(/\s+$/, ''), font, pt) });
        });
      });
      var cur = [], lines = [cur], cx = x, lineHasInk = false, run = null;   // run: words set as one string
      function flush() { if (run) cur.push({ k: 'text', x: run.x, s: run.s.replace(/\s+$/, '') }); run = null; }
      tokens.forEach(function (tk) {
        if (lineHasInk && cx + tk.w > maxX + 0.01) { flush(); cx = indent; cur = []; lines.push(cur); lineHasInk = false; }
        if (tk.blank) { flush(); cur.push({ k: 'blank', x: cx + 0.5, x2: cx + tk.w }); cx += tk.w; }
        else if (tk.date) { flush(); cur.push({ k: 'date', x: cx, iso: tk.date }); cx += tk.w; }
        else {
          if (!run) run = { x: cx, s: '' };
          run.s += tk.s; cx = run.x + measure(run.s, font, pt);
        }
        lineHasInk = true;
      });
      flush();
      return lines;
    };
    B.drawLine = function (line, base, font, pt, color) {
      line.forEach(function (p) {
        if (p.k === 'text') B.text(p.x, base, p.s, font, pt, color);
        else if (p.k === 'date') B.drawDate(p.x, base, p.iso, font, pt, color);
        else B.rule(p.x, p.x2, base + 0.9);
      });
    };
    // Wrap and draw in one go; returns the baselines used.
    B.inline = function (segs, x, indent, yy, maxX, font, pt, pitch, blankLen, color) {
      return B.wrap(segs, x, indent, maxX, font, pt, blankLen).map(function (line, i) {
        B.drawLine(line, yy + i * pitch, font, pt, color);
        return yy + i * pitch;
      });
    };

    // Red bar with white Rubik Bold, as on the sheets. cols = [[x, label], ...] for a table header.
    B.bar = function (x, yy, w, label, cols, pt) {
      pt = pt || 11;
      B.add({ t: 'rect', x: x, y: yy, w: w, h: B.BAR_H, r: 1.6, fill: 'red' });
      var base = yy + B.BAR_H / 2 + B.cap('bold', pt) / 2;
      (cols || [[x + B.INSET, label]]).forEach(function (c) { B.text(c[0], base, c[1], 'bold', pt, 'white'); });
    };
    B.section = function (title, keep) {   // a bar across the page with room for `keep` mm under it
      B.y += 6;
      B.ensure(B.BAR_H + (keep || 14));
      B.bar(B.X0, B.y, B.CW, title);
      B.y += B.BAR_H + 2;
    };

    /* Label-value rows, one or two cells per row. B.y is the top of the free space.
       cells: {label, value: segs, blank: mm}. o: {x0, x1, gap, pt, lfont, font, labelW, pitch} */
    B.fields = function (rows, o) {
      o = o || {};
      var x0 = o.x0 == null ? B.X0 + B.INSET : o.x0, x1 = o.x1 == null ? B.X1 : o.x1, gap = o.gap || 8;
      var pt = o.pt || 11, lfont = o.lfont || 'bold', font = o.font || 'reg', pitch = o.pitch || 5.6;
      rows.forEach(function (row) {
        var cells = row.filter(Boolean), n = cells.length;
        if (!n) return;
        var w = (x1 - x0 - gap * (n - 1)) / n;
        var laid = cells.map(function (c, i) {
          var x = x0 + i * (w + gap);
          var vx = o.labelW ? x + o.labelW : x + measure(c.label + ' ', lfont, pt);
          var vfont = c.font || font;
          return { c: c, x: x, vx: vx, font: vfont, lines: B.wrap(c.value, vx, vx, x + w, vfont, pt, c.blank || (x + w - vx)) };
        });
        var most = Math.max.apply(null, laid.map(function (l) { return l.lines.length; }));
        B.ensure(5 + (most - 1) * pitch + 2.5);
        var base = B.y + 5;
        laid.forEach(function (l) {
          B.text(l.x, base, l.c.label, lfont, pt);
          l.lines.forEach(function (line, i) { B.drawLine(line, base + i * pitch, l.font, pt); });
        });
        B.y = base + (most - 1) * pitch + 2.5;
      });
    };

    /* A table with a red header bar; long tables continue on the next page with the header repeated.
       cols = [{label, f: share of the width, align: 'center'}]; rows = [[segs, ...], ...] */
    B.table = function (cols, rows, o) {
      o = o || {};
      var CELL = o.pt || 10.5, LP = 4.8, PADV = 2.7, c = B.cap('reg', CELL);
      var colX = [B.X0], acc = B.X0;
      cols.forEach(function (col) { acc += B.CW * col.f; colX.push(acc); });
      colX[colX.length - 1] = B.X1;
      function head() {
        B.bar(B.X0, B.y, B.CW, null, cols.map(function (col, i) {
          var x = colX[i] + 2.5;
          if (col.align === 'center') x = (colX[i] + colX[i + 1]) / 2 - measure(col.label, 'bold', 11) / 2;
          return [x, col.label];
        }));
        B.y += B.BAR_H + 1.6;
      }
      B.ensure(B.BAR_H + 14);
      head();
      var all = rows.concat(new Array(rows.length ? 0 : (o.blankRows || 4)).fill(null));
      all.forEach(function (cells) {
        var laid = cols.map(function (col, i) {
          if (!cells || !cells[i].length) return [];
          var x = colX[i] + 2.5, maxX = colX[i + 1] - 2.5;
          var lines = B.wrap(cells[i], x, x, maxX, 'reg', CELL, 0);
          if (col.align === 'center' && lines.length === 1 && cells[i].length === 1 && cells[i][0].s) {
            lines = [[{ k: 'text', x: (colX[i] + colX[i + 1]) / 2 - measure(cells[i][0].s, 'reg', CELL) / 2, s: cells[i][0].s }]];
          }
          return lines;
        });
        var n = Math.max(1, Math.max.apply(null, laid.map(function (l) { return l.length; })));
        var h = 2 * PADV + c + (n - 1) * LP + 0.6;
        if (!B.fits(h)) { B.newPage(); head(); }
        cols.forEach(function (col, i) {
          B.add({ t: 'rect', x: colX[i], y: B.y, w: colX[i + 1] - colX[i], h: h, stroke: 'black', lw: 0.5 });
          laid[i].forEach(function (line, j) { B.drawLine(line, B.y + PADV + c + 0.3 + j * LP, 'reg', CELL); });
        });
        B.y += h;
      });
    };

    /* Sign-off blocks side by side: [{title, rows: [{label, value: segs} | {label, sig: {src, w, h}}]}] */
    B.signColumns = function (blocks, o) {
      o = o || {};
      var n = blocks.length, slots = Math.max(n, o.minCols || 1), gap = 6, w = (B.CW - gap * (slots - 1)) / slots, pt = o.pt || 10, pitch = 5.2;
      function column(b, x) {   // draws (or measures, in a dry run) one column from B.y; returns its height
        B.bar(x, B.y, w, b.title, null, n > 2 ? 10.5 : 11);
        var base = B.y + B.BAR_H + 0.5;
        b.rows.forEach(function (r) {
          base += r.sig !== undefined ? 14 : 7;   // room to sign by hand above every signature line
          var vx = B.text(x + 1.5, base, r.label + ' ', 'reg', pt);
          if (r.sig !== undefined) {
            B.rule(vx + 0.5, x + w - 1.5, base + 1.2);
            var s = r.sig;
            if (s && s.src) {
              var k = Math.min(12 / s.h, (x + w - 1.5 - vx - 2) / s.w), iw = s.w * k, ih = s.h * k;
              B.add({ t: 'image', x: vx + 1.5, y: base + 2.2 - ih, w: iw, h: ih, src: s.src });
            }
          } else {
            var lines = B.wrap(r.value, vx, x + 1.5, x + w - 1.5, 'reg', pt, x + w - 1.5 - vx);
            lines.forEach(function (line, i) { B.drawLine(line, base + i * pitch, 'reg', pt); });
            base += (lines.length - 1) * pitch;
          }
        });
        return base + 3 - B.y;
      }
      var tallest = B.dry(function () { return Math.max.apply(null, blocks.map(function (b, i) { return column(b, B.X0 + i * (w + gap)); })); });
      B.y += o.gapAbove == null ? 10 : o.gapAbove;
      B.ensure(tallest);
      blocks.forEach(function (b, i) { column(b, B.X0 + i * (w + gap)); });
      B.y += tallest;
    };

    // Brand call-out circle (red, white Rubik Bold), no wider than two capital O's of the headline.
    B.callout = function (cx, cy, d, label) {
      B.add({ t: 'circle', cx: cx, cy: cy, r: d / 2, fill: 'red' });
      var pt = Math.min(9, 0.74 * d / measure(label, 'bold', 1));
      B.textAt(cx, cy + B.cap('bold', pt) / 2, label, 'bold', pt, 'white', 'center');
    };

    B.finish = function () {
      B.pages.push(B.ops); B.ops = [];
      var pages = B.pages;
      if (pages.length > 1) pages.forEach(function (p, i) {
        var s = 'Page ' + (i + 1) + ' of ' + pages.length;
        p.push({ t: 'text', x: B.X1 - measure(s, 'reg', 8), y: B.H - 10, s: s, font: 'reg', size: 8, color: 'black' });
      });
      return { W: B.W, H: B.H, pages: pages };
    };
    return B;
  }

  function header(B, title, pt) {   // logo top left, uppercase title under it (office-form treatment, like a letterhead)
    B.newPage();
    B.add({ t: 'logo', x: B.X0, y: 13, w: 28 });
    B.text(B.X0, 33, title, 'head', pt || 22);
    return B.X0 + B.textWidth(title, pt || 22);
  }

  /* ============ Handover Sheet: the existing form's layout, unchanged ============ */
  function handoverName(r) { return seg(r.name, r.behalf && r.bName ? ', on behalf of ' + r.bName : ''); }
  function handoverId(r) { return seg(r.id, r.behalf && r.bId ? ' on behalf of ' + r.bId : ''); }

  function handover(d, measure) {
    var B = builder(d.paper, measure, 24), X0 = B.X0, X1 = B.X1, BODY = 11;
    header(B, 'HANDOVER SHEET');
    var y = 43.5;
    var lx = B.text(X0, y, 'Date: ', 'reg', BODY);
    B.inline(dateSeg(d.date), lx, lx, y, X1, 'reg', BODY, 5.6, 50);
    y += 7.5;
    lx = B.text(X0, y, 'Remarks: ', 'reg', BODY);
    B.y = B.inline(textSeg(d.remarks), lx, lx, y, X1, 'reg', BODY, 5.6, 100).pop() + 6;

    var items = (d.items || []).filter(function (it) { return it.item || it.by || it.date; });
    B.table([{ label: 'Item', f: 0.40 }, { label: 'Delivered By', f: 0.32 }, { label: 'Received Date', f: 0.28 }],
      items.map(function (it) { return [textSeg(it.item), textSeg(it.by), dateSeg(it.date)]; }), { blankRows: 4 });

    function block(title, rows) {
      var need = B.BAR_H + 8.5 + rows.reduce(function (a, r) { return a + (r.sig ? 17 : 8); }, 0);
      B.y += 11;
      if (!B.fits(need)) B.newPage();
      B.bar(X0, B.y, B.CW, title);
      var base = B.y + B.BAR_H + 8.5 - 8;
      rows.forEach(function (r) {
        base += r.sig ? 17 : 8;
        var x = B.text(X0 + B.INSET, base, r.label + ' ', 'reg', BODY);
        if (r.sig) {
          B.rule(x + 1, x + 66, base + 1.2);
          var s = r.value;
          if (s && s.src) {
            var k = Math.min(15 / s.h, 62 / s.w), w = s.w * k, h = s.h * k;
            B.add({ t: 'image', x: x + 3, y: base + 2.4 - h, w: w, h: h, src: s.src });
          }
        } else {
          base = B.inline(r.value, x, x, base, X1, 'reg', BODY, 5.6, 70).pop();
        }
      });
      B.y = base;
    }
    var rc = d.recv || {}, hd = d.hand || {};
    block('Items Received By:', [
      { label: 'Name:', value: handoverName(rc) },
      { label: 'ID No.:', value: handoverId(rc) },
      { label: 'Signature:', sig: true, value: rc.sig },
      { label: 'Date:', value: dateSeg(rc.date) }
    ]);
    block('Items Handed Over By:', [
      { label: 'Name:', value: textSeg(hd.name) },
      { label: 'Designation:', value: textSeg(hd.desig) },
      { label: 'Signature:', sig: true, value: hd.sig },
      { label: 'Date:', value: dateSeg(hd.date) }
    ]);
    return B.finish();
  }

  /* ============ Dispatch Request ============ */
  function qtyTotal(items) {   // the sum of the quantities, when every filled-in quantity is a plain number
    var total = 0, ok = false;
    for (var i = 0; i < items.length; i++) {
      var q = (items[i].qty || '').trim();
      if (!q) { if ((items[i].desc || '').trim()) return null; continue; }   // an item without a quantity: no total
      if (!/^\d+(\.\d+)?$/.test(q.replace(/,/g, ''))) return null;
      total += parseFloat(q.replace(/,/g, '')); ok = true;
    }
    return ok ? Math.round(total * 100) / 100 : null;
  }

  function dispatch(d, measure) {
    var B = builder(d.paper, measure, 20), X0 = B.X0, X1 = B.X1;
    var titleEnd = header(B, 'DISPATCH REQUEST');
    if (d.urgent) {   // the one fact worth a circle: red, beside the headline, two capital O's wide at most
      var dia = 1.516 * 22 * PT;
      B.callout(titleEnd + 3 + dia / 2, 33 - B.cap('head', 22) / 2, dia, 'Urgent');
    }
    var ref = (d.ref || '').trim();
    B.onPage = function () {
      B.text(X0, 15, 'Dispatch request' + (ref ? '  ·  ' + ref : ''), 'bold', 8);
      B.y = 22;
    };
    B.y = 38.5;
    B.fields([
      [{ label: 'Request No.', value: textSeg(d.ref), blank: 40 }, { label: 'Date', value: dateSeg(d.date), blank: 45 }],
      [{ label: 'Required by', value: dateSeg(d.needBy), blank: 45 }, { label: 'Priority', value: d.blankForm ? [] : [{ s: d.urgent ? 'Urgent' : 'Normal' }], blank: 30 }]
    ], { x0: X0, x1: X1 });

    var rq = d.req || {}, to = d.to || {};
    B.section('Requested By');
    B.fields([
      [{ label: 'Name', value: textSeg(rq.name) }, { label: 'Department', value: textSeg(rq.dept) }],
      [{ label: 'Designation', value: textSeg(rq.desig) }, { label: 'Contact No.', value: textSeg(rq.phone) }]
    ]);

    B.section('Dispatch Details');
    B.fields([
      [{ label: 'Dispatch from', value: textSeg(d.from) }],
      [{ label: 'Deliver to', value: textSeg(to.name) }, { label: 'Contact No.', value: textSeg(to.phone) }],
      [{ label: 'Organisation / Shop', value: textSeg(to.org) }],
      [{ label: 'Address / Island', value: textSeg(to.addr) }],
      [{ label: 'Mode of transport', value: textSeg(d.mode) }, { label: 'Cost centre', value: textSeg(d.cost) }],
      [{ label: 'Purpose', value: textSeg(d.purpose) }]
    ]);

    var items = (d.items || []).filter(function (it) { return it.desc || it.qty || it.notes; });
    B.y += 6;
    B.table([{ label: 'No.', f: 0.08, align: 'center' }, { label: 'Description', f: 0.44 }, { label: 'Qty', f: 0.10, align: 'center' },
      { label: 'Unit', f: 0.12 }, { label: 'Remarks', f: 0.26 }],
    items.map(function (it, i) { return [[{ s: String(i + 1) }], textSeg(it.desc), textSeg(it.qty), (it.qty || '').trim() ? textSeg(it.unit) : [], textSeg(it.notes)]; }),
    { blankRows: 5 });
    var total = qtyTotal(items);
    if (total !== null && items.length > 1) {
      B.ensure(8);
      B.textAt(X1, B.y + 5.5, 'Total quantity: ' + total.toLocaleString('en-US'), 'bold', 10, 'black', 'right');
      B.y += 6;
    }

    B.y += 4;
    B.fields([[{ label: 'Special instructions', value: textSeg(d.notes) }]], { x0: X0, x1: X1 });

    var ap = d.appr || {}, dp = d.disp || {};
    B.signColumns([
      { title: 'Requested By', rows: [{ label: 'Name:', value: textSeg(rq.name) }, { label: 'Signature:', sig: rq.sig }, { label: 'Date:', value: dateSeg(rq.date) }] },
      { title: 'Approved By', rows: [{ label: 'Name:', value: textSeg(ap.name) }, { label: 'Designation:', value: textSeg(ap.desig) }, { label: 'Signature:', sig: ap.sig }, { label: 'Date:', value: dateSeg(ap.date) }] },
      { title: 'Dispatched By', rows: [{ label: 'Name:', value: textSeg(dp.name) }, { label: 'Signature:', sig: dp.sig }, { label: 'Date:', value: dateSeg(dp.date) }] }
    ], { gapAbove: 8 });
    return B.finish();
  }

  /* ============ Memo ============ */
  function memo(d, measure) {
    var B = builder(d.paper, measure, 24), X0 = B.X0, X1 = B.X1, BODY = 11, PITCH = 5.6;
    header(B, 'MEMO');
    var subject = (d.subject || '').trim(), fr = d.from || {};
    B.onPage = function () {
      B.text(X0, 15, 'Memo' + (subject ? '  ·  ' + subject : ''), 'bold', 8);
      B.rule(X0, X1, 18, 0.5);
      B.y = 24;
    };
    B.y = 38.5;
    var rows = [[{ label: 'To:', value: textSeg(d.to), blank: 90 }],
      [{ label: 'From:', value: textSeg(joinText(fr.name, fr.desig)), blank: 90 }]];
    if ((d.cc || '').trim()) rows.push([{ label: 'CC:', value: textSeg(d.cc) }]);
    rows.push([{ label: 'Date:', value: dateSeg(d.date), blank: 50 }]);
    if ((d.ref || '').trim()) rows.push([{ label: 'Ref:', value: textSeg(d.ref) }]);
    rows.push([{ label: 'Subject:', value: textSeg(d.subject), blank: 110, font: 'bold' }]);
    B.fields(rows, { x0: X0, x1: X1, labelW: 22 });
    B.y += 1.5;
    B.rule(X0, X1, B.y, 0.75);
    B.y += 5;

    // body: one line of the box is one line of the memo; blank lines separate paragraphs; "-" or "•" makes a bullet
    var gapPending = false, first = true;
    (d.body || '').replace(/\r/g, '').split('\n').forEach(function (raw) {
      var line = raw.replace(/\s+$/, '');
      if (!line.trim()) { gapPending = !first; return; }
      var bullet = /^\s*[-*\u2022\u2013]\s+(.*)$/.exec(line), num = /^\s*(\d{1,3}[.)])\s+(.*)$/.exec(line);
      var x = X0, indent = X0, mark = null, text = line.trim();
      if (bullet) { mark = '\u2022'; text = bullet[1]; x = indent = X0 + 6; }
      else if (num) { mark = num[1]; text = num[2]; x = indent = X0 + 8; }
      var lines = B.wrap([{ s: text }], x, indent, X1, 'reg', BODY, 0);
      if (gapPending) B.y += 3.2;
      gapPending = false;
      lines.forEach(function (ln, i) {
        if (!B.fits(PITCH)) B.newPage();
        var base = B.y + 4;
        if (i === 0 && mark) B.text(mark === '\u2022' ? X0 + 1.5 : X0, base, mark, 'reg', BODY);
        B.drawLine(ln, base, 'reg', BODY);
        B.y += PITCH;
      });
      first = false;
    });
    if (first) {   // nothing written yet: lines to write on
      for (var i = 0; i < 6; i++) { B.rule(X0, X1, B.y + 7); B.y += 8; }
    }

    if (d.signBlock !== false) {   // the sender's signature, name and designation
      B.y += 10;
      B.ensure(32);
      var s = fr.sig, top = B.y;
      if (s && s.src) {
        var k = Math.min(16 / s.h, 62 / s.w), w = s.w * k, h = s.h * k;
        B.add({ t: 'image', x: X0, y: top + 17 - h, w: w, h: h, src: s.src });
      }
      B.rule(X0, X0 + 66, top + 18.5);
      B.y = top + 18.5;
      if ((fr.name || '').trim()) {   // typed: the name in bold, the designation under it
        B.fields([[{ label: '', value: textSeg(fr.name), font: 'bold' }]], { x0: X0, x1: X1, labelW: 0.001 });
        if ((fr.desig || '').trim()) { B.y -= 1.5; B.fields([[{ label: '', value: textSeg(fr.desig) }]], { x0: X0, x1: X1, labelW: 0.001 }); }
      } else {                         // left blank: labelled lines to write on
        B.fields([[{ label: 'Name:', value: [], blank: 52 }], [{ label: 'Designation:', value: textSeg(fr.desig), blank: 44 }]],
          { x0: X0, x1: X1, lfont: 'reg' });
      }
    }
    var ap = (d.approvers || []).filter(function (a) { return a && (a.role || a.name || a.desig || a.sig || a.date); });
    if (ap.length) {
      B.signColumns(ap.map(function (a) {
        return { title: (a.role || '').trim() || 'Approved by', rows: [
          { label: 'Name:', value: textSeg(a.name) }, { label: 'Designation:', value: textSeg(a.desig) },
          { label: 'Signature:', sig: a.sig }, { label: 'Date:', value: dateSeg(a.date) }] };
      }), { gapAbove: 8, minCols: 2 });
    }
    return B.finish();
  }

  var LAYOUTS = { dispatch: dispatch, handover: handover, memo: memo };
  function layout(d, measure) { return (LAYOUTS[d.type] || handover)(d, measure); }

  // ---- renderers
  var FONT_CSS = { reg: ['DM Rubik', 400], bold: ['DM Rubik', 700], head: ['DM Outfit', 800] };
  var SCREEN = { black: '#000000', white: '#FFFFFF', red: '#ED1C24' };
  var PRINT = { black: [0, 0, 0, 1], white: [0, 0, 0, 0], red: [0, 1, 1, 0] };  // CMYK; red is the paper-print build
  var PDF_FONT = { reg: ['Rubik', 'normal'], bold: ['Rubik', 'bold'], head: ['Outfit', 'normal'] };

  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function n(v) { return Math.round(v * 1000) / 1000; }

  function logoSVG(x, y, w, fill) {
    var L = global.HS_LOGO, k = w / L.w;
    return '<g transform="translate(' + n(x) + ' ' + n(y) + ') scale(' + k + ')" fill="' + fill + '">' +
      L.paths.map(function (d) { return '<path fill-rule="evenodd" d="' + d + '"/>'; }).join('') + '</g>';
  }

  function toSVG(page, W, H, label) {
    var out = ['<svg xmlns="http://www.w3.org/2000/svg" xml:space="preserve" viewBox="0 0 ' + W + ' ' + H + '" ' +
      'style="white-space:pre;font-kerning:none;font-variant-ligatures:none" role="img" aria-label="' + esc(label || 'Page') + '">'];
    out.push('<rect width="' + W + '" height="' + H + '" fill="#FFFFFF"/>');
    page.forEach(function (o) {
      if (o.t === 'text') {
        var f = FONT_CSS[o.font];
        out.push('<text x="' + n(o.x) + '" y="' + n(o.y) + '" font-family="' + f[0] + '" font-weight="' + f[1] +
          '" font-size="' + n(o.size * PT) + '" fill="' + SCREEN[o.color] + '">' + esc(o.s) + '</text>');
      } else if (o.t === 'rect') {
        out.push('<rect x="' + n(o.x) + '" y="' + n(o.y) + '" width="' + n(o.w) + '" height="' + n(o.h) + '"' +
          (o.r ? ' rx="' + o.r + '"' : '') +
          (o.fill ? ' fill="' + SCREEN[o.fill] + '"' : ' fill="none" stroke="' + SCREEN[o.stroke] + '" stroke-width="' + n(o.lw * PT) + '"') + '/>');
      } else if (o.t === 'line') {
        out.push('<line x1="' + n(o.x1) + '" y1="' + n(o.y1) + '" x2="' + n(o.x2) + '" y2="' + n(o.y2) +
          '" stroke="' + SCREEN[o.color] + '" stroke-width="' + n(o.lw * PT) + '"/>');
      } else if (o.t === 'circle') {
        out.push('<circle cx="' + n(o.cx) + '" cy="' + n(o.cy) + '" r="' + n(o.r) + '" fill="' + SCREEN[o.fill] + '"/>');
      } else if (o.t === 'image') {
        out.push('<image x="' + n(o.x) + '" y="' + n(o.y) + '" width="' + n(o.w) + '" height="' + n(o.h) + '" href="' + esc(o.src) + '"/>');
      } else if (o.t === 'logo') {
        out.push(logoSVG(o.x, o.y, o.w, SCREEN.red));
      }
    });
    out.push('</svg>');
    return out.join('');
  }

  function drawLogoPDF(doc, x, y, w) {
    var L = global.HS_LOGO, k = w / L.w;
    doc.setFillColor.apply(doc, PRINT.red);
    L.paths.forEach(function (d) {
      var re = /([MLCZ])([^MLCZ]*)/g, m;
      while ((m = re.exec(d))) {
        var v = m[2].trim() ? m[2].trim().split(/\s+/).map(Number) : [];
        var p = [];
        for (var i = 0; i < v.length; i += 2) p.push(x + v[i] * k, y + v[i + 1] * k);
        if (m[1] === 'M') doc.moveTo(p[0], p[1]);
        else if (m[1] === 'L') doc.lineTo(p[0], p[1]);
        else if (m[1] === 'C') doc.curveTo(p[0], p[1], p[2], p[3], p[4], p[5]);
        else doc.close();
      }
      doc.fillEvenOdd();
    });
  }

  function toPDF(doc, result) {
    result.pages.forEach(function (page, i) {
      if (i) doc.addPage();
      page.forEach(function (o) {
        if (o.t === 'text') {
          var f = PDF_FONT[o.font];
          doc.setFont(f[0], f[1]);
          doc.setFontSize(o.size);
          doc.setTextColor.apply(doc, PRINT[o.color]);
          doc.text(o.s, o.x, o.y);
        } else if (o.t === 'rect') {
          if (o.fill) {
            doc.setFillColor.apply(doc, PRINT[o.fill]);
            if (o.r) doc.roundedRect(o.x, o.y, o.w, o.h, o.r, o.r, 'F');
            else doc.rect(o.x, o.y, o.w, o.h, 'F');
          } else {
            doc.setDrawColor.apply(doc, PRINT[o.stroke]);
            doc.setLineWidth(o.lw * PT);
            doc.rect(o.x, o.y, o.w, o.h, 'S');
          }
        } else if (o.t === 'line') {
          doc.setDrawColor.apply(doc, PRINT[o.color]);
          doc.setLineWidth(o.lw * PT);
          doc.line(o.x1, o.y1, o.x2, o.y2);
        } else if (o.t === 'circle') {
          doc.setFillColor.apply(doc, PRINT[o.fill]);
          doc.circle(o.cx, o.cy, o.r, 'F');
        } else if (o.t === 'image') {
          doc.addImage(o.src, 'PNG', o.x, o.y, o.w, o.h, undefined, 'FAST');
        } else if (o.t === 'logo') {
          drawLogoPDF(doc, o.x, o.y, o.w);
        }
      });
    });
    return doc;
  }

  global.DMLayout = {
    PAPER: PAPER, PDF_FONT: PDF_FONT, layout: layout, toSVG: toSVG, toPDF: toPDF, logoSVG: logoSVG,
    formatDate: formatDate, dateParts: dateParts, qtyTotal: qtyTotal
  };
})(window);
