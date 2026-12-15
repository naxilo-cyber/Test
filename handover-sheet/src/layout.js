/* Handover Sheet - page layout.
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

  // ---- the sheet's text, shared by the preview, the PDF and the app's checks
  function receiverName(r) { return seg(r.name, r.behalf && r.bName ? ', on behalf of ' + r.bName : ''); }
  function receiverId(r) { return seg(r.id, r.behalf && r.bId ? ' on behalf of ' + r.bId : ''); }
  function seg(main, tail) {   // a value, or a blank to write on followed by the tail
    main = (main || '').trim();
    var out = main ? [{ s: main }] : (tail ? [{ blank: 42 }] : []);
    if (tail) out.push({ s: tail });
    return out;
  }
  function textSeg(v) { v = (v || '').trim(); return v ? [{ s: v }] : []; }
  function dateSeg(v) { return dateParts(v) ? [{ date: v }] : []; }

  /* layout(sheet, measure) -> { W, H, pages: [[op, ...], ...] }
     measure(text, font, sizePt) gives the text width in mm; font is 'reg', 'bold' or 'head'.
     ops: {t:'text', x, y, s, font, size, color} | {t:'rect', x, y, w, h, r, fill | stroke, lw}
          {t:'line', x1, y1, x2, y2, lw, color} | {t:'image', x, y, w, h, src} | {t:'logo', x, y, w} */
  function layout(sheet, measure) {
    var size = PAPER[sheet.paper] || PAPER.a4, W = size[0], H = size[1];
    var X0 = 24, X1 = W - 24, CW = X1 - X0, BOTTOM = H - 20;
    var BODY = 11, CELL = 10.5, BAR = 11, INSET = 3.5, BAR_H = 9;
    var pages = [], ops = [], y = 0;

    function add(op) { ops.push(op); }
    function cap(font, pt) { return CAP[font] * pt * PT; }
    function text(x, yy, s, font, pt, color) {
      var lead = /^\s+/.exec(s || '');      // leading spaces become a shift, so no renderer can collapse them
      if (lead) { x += measure(lead[0], font, pt); s = s.slice(lead[0].length); }
      if (s) add({ t: 'text', x: x, y: yy, s: s, font: font, size: pt, color: color || 'black' });
      return x + (s ? measure(s, font, pt) : 0);
    }
    function rule(x1, x2, yy) { add({ t: 'line', x1: x1, y1: yy, x2: x2, y2: yy, lw: 0.5, color: 'black' }); }
    function newPage() { if (ops.length) pages.push(ops); ops = []; y = 20; }

    // A date as three runs, the ordinal raised and smaller, as the original sheet sets it.
    function dateWidth(iso, font, pt) {
      var p = dateParts(iso);
      return measure(p.day, font, pt) + measure(p.suf, font, pt * 0.62) + measure(p.rest, font, pt);
    }
    function drawDate(x, yy, iso, font, pt) {
      var p = dateParts(iso);
      x = text(x, yy, p.day, font, pt);
      x = text(x + 0.1, yy - pt * PT * 0.33, p.suf, font, pt * 0.62);
      return text(x, yy, p.rest, font, pt);
    }

    /* Inline text that wraps: segs = [{s}, {date}, {blank: mm}]. The first line starts at x, later lines at
       indent; returns the baselines used. An empty value becomes a line to write on. */
    function inline(segs, x, indent, yy, maxX, font, pt, pitch, blankLen) {
      if (!segs.length) segs = [{ blank: blankLen }];
      var tokens = [];
      segs.forEach(function (sg) {
        if (sg.blank) tokens.push({ blank: true, w: Math.min(sg.blank, maxX - indent) });
        else if (sg.date) tokens.push({ date: sg.date, w: dateWidth(sg.date, font, pt) });
        else (sg.s.match(/\S+\s*|\s+/g) || []).forEach(function (word) {
          var w = measure(word.replace(/\s+$/, ''), font, pt);
          if (w <= maxX - indent) return tokens.push({ s: word, w: w, adv: measure(word, font, pt) });
          var chunk = '';                                     // a word longer than the measure: break it
          word.split('').forEach(function (ch) {
            if (chunk && measure(chunk + ch, font, pt) > maxX - indent) {
              tokens.push({ s: chunk, w: measure(chunk, font, pt), adv: measure(chunk, font, pt) });
              chunk = '';
            }
            chunk += ch;
          });
          if (chunk) tokens.push({ s: chunk, w: measure(chunk.replace(/\s+$/, ''), font, pt), adv: measure(chunk, font, pt) });
        });
      });
      var cx = x, base = yy, lines = [yy], lineHasInk = false, run = null;   // run: words set as one string
      function flush() { if (run) text(run.x, base, run.s.replace(/\s+$/, ''), font, pt); run = null; }
      tokens.forEach(function (tk) {
        if (lineHasInk && cx + tk.w > maxX + 0.01) { flush(); cx = indent; base += pitch; lines.push(base); lineHasInk = false; }
        if (tk.blank) { flush(); rule(cx + 0.5, cx + tk.w, base + 0.9); cx += tk.w; }
        else if (tk.date) { flush(); cx = drawDate(cx, base, tk.date, font, pt); }
        else {
          if (!run) run = { x: cx, s: '' };
          run.s += tk.s; cx = run.x + measure(run.s, font, pt);
        }
        lineHasInk = true;
      });
      flush();
      return lines;
    }

    function bar(x, yy, w, label, cols) {
      add({ t: 'rect', x: x, y: yy, w: w, h: BAR_H, r: 1.6, fill: 'red' });
      var base = yy + BAR_H / 2 + cap('bold', BAR) / 2;
      (cols || [[x + INSET, label]]).forEach(function (c) { text(c[0], base, c[1], 'bold', BAR, 'white'); });
    }

    // ---- page 1 header: logo, title, date, remarks
    newPage();
    add({ t: 'logo', x: X0, y: 13, w: 28 });
    text(X0, 33, 'HANDOVER SHEET', 'head', 22);
    y = 43.5;
    var lx = text(X0, y, 'Date: ', 'reg', BODY);
    inline(dateSeg(sheet.date), lx, lx, y, X1, 'reg', BODY, 5.6, 50);
    y += 7.5;
    lx = text(X0, y, 'Remarks: ', 'reg', BODY);
    y = inline(textSeg(sheet.remarks), lx, lx, y, X1, 'reg', BODY, 5.6, 100).pop();

    // ---- items table
    var colX = [X0, X0 + CW * 0.40, X0 + CW * 0.72, X1];
    var heads = ['Item', 'Delivered By', 'Received Date'];
    function tableHead() {
      bar(X0, y, CW, null, heads.map(function (h, i) { return [colX[i] + 2.5, h]; }));
      y += BAR_H + 1.6;
    }
    y += 6;
    tableHead();
    var items = (sheet.items || []).filter(function (it) { return it.item || it.by || it.date; });
    var blankRows = items.length ? 0 : 4;
    var c = cap('reg', CELL), LP = 4.8, PADV = 2.7;
    function rowLines(it) {    // dry run of each cell to learn the row height
      var cells = [textSeg(it.item), textSeg(it.by), dateSeg(it.date)];
      var saved = ops; ops = [];
      var n = cells.map(function (sg, i) {
        return inline(sg, colX[i] + 2.5, colX[i] + 2.5, 0, colX[i + 1] - 2.5, 'reg', CELL, LP, 1e9).length;
      });
      ops = saved;
      return { cells: cells, n: Math.max.apply(null, n) };
    }
    items.concat(new Array(blankRows).fill(null)).forEach(function (it) {
      var r = it ? rowLines(it) : { cells: null, n: 1 };
      var h = 2 * PADV + c + (r.n - 1) * LP + 0.6;
      if (y + h > BOTTOM) { newPage(); tableHead(); }
      for (var i = 0; i < 3; i++) {
        add({ t: 'rect', x: colX[i], y: y, w: colX[i + 1] - colX[i], h: h, stroke: 'black', lw: 0.5 });
        if (r.cells && r.cells[i].length) {
          inline(r.cells[i], colX[i] + 2.5, colX[i] + 2.5, y + PADV + c + 0.3, colX[i + 1] - 2.5, 'reg', CELL, LP, 0);
        }
      }
      y += h;
    });

    // ---- signature blocks
    function block(title, rows) {
      var need = BAR_H + 8.5 + rows.reduce(function (a, r) { return a + (r.sig ? 17 : 8); }, 0);
      y += 11;
      if (y + need > BOTTOM) newPage();
      bar(X0, y, CW, title);
      var base = y + BAR_H + 8.5 - 8;
      rows.forEach(function (r) {
        base += r.sig ? 17 : 8;
        var x = text(X0 + INSET, base, r.label + ' ', 'reg', BODY);
        if (r.sig) {
          rule(x + 1, x + 66, base + 1.2);
          var s = r.value;
          if (s && s.src) {
            var k = Math.min(15 / s.h, 62 / s.w), w = s.w * k, h = s.h * k;
            add({ t: 'image', x: x + 3, y: base + 2.4 - h, w: w, h: h, src: s.src });
          }
        } else {
          base = inline(r.value, x, x, base, X1, 'reg', BODY, 5.6, 70).pop();
        }
      });
      y = base;
    }
    var rc = sheet.recv || {}, hd = sheet.hand || {};
    block('Items Received By:', [
      { label: 'Name:', value: receiverName(rc) },
      { label: 'ID No.:', value: receiverId(rc) },
      { label: 'Signature:', sig: true, value: rc.sig },
      { label: 'Date:', value: dateSeg(rc.date) }
    ]);
    block('Items Handed Over By:', [
      { label: 'Name:', value: textSeg(hd.name) },
      { label: 'Designation:', value: textSeg(hd.desig) },
      { label: 'Signature:', sig: true, value: hd.sig },
      { label: 'Date:', value: dateSeg(hd.date) }
    ]);
    pages.push(ops);

    if (pages.length > 1) pages.forEach(function (p, i) {
      var s = 'Page ' + (i + 1) + ' of ' + pages.length;
      p.push({ t: 'text', x: X1 - measure(s, 'reg', 8), y: H - 10, s: s, font: 'reg', size: 8, color: 'black' });
    });
    return { W: W, H: H, pages: pages };
  }

  // ---- renderers
  var FONT_CSS = { reg: ['HS Rubik', 400], bold: ['HS Rubik', 700], head: ['HS Outfit', 800] };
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

  function toSVG(page, W, H) {
    var out = ['<svg xmlns="http://www.w3.org/2000/svg" xml:space="preserve" viewBox="0 0 ' + W + ' ' + H + '" ' +
      'style="white-space:pre;font-kerning:none;font-variant-ligatures:none" role="img" aria-label="Handover sheet page">'];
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
        } else if (o.t === 'image') {
          doc.addImage(o.src, 'PNG', o.x, o.y, o.w, o.h, undefined, 'FAST');
        } else if (o.t === 'logo') {
          drawLogoPDF(doc, o.x, o.y, o.w);
        }
      });
    });
    return doc;
  }

  global.HSLayout = {
    PAPER: PAPER, PDF_FONT: PDF_FONT, layout: layout, toSVG: toSVG, toPDF: toPDF, logoSVG: logoSVG,
    formatDate: formatDate, dateParts: dateParts
  };
})(window);
