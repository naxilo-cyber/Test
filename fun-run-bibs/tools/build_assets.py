#!/usr/bin/env python3
"""Generate assets.js for the Fun Run bib web app.

Everything the browser needs that never changes from bib to bib is produced here,
by the skill's own tested script (funrun_bibs.py), so the web app cannot drift from it:

  - glyph outlines and exact bounds for Outfit ExtraBold and Rubik Medium
    (as fontTools draws them, which is what the script writes into the PDF)
  - the two font files (for HarfBuzz shaping in the browser)
  - every heart flag as ready-made PDF drawing operators
  - the complex flag artwork (coat of arms, lion, ...) as PDF form streams
  - layout constants, country aliases and palettes
  - the HarfBuzz WebAssembly binary

Usage:
  python3 tools/build_assets.py --work WORKDIR --hb-wasm hb.wasm --out assets.js

WORKDIR is the skill's work folder: funrun_bibs.py next to fonts/ and ref/
(see "Part 2, steps 1-2" of the fun-run-bib skill).
"""
import argparse, base64, hashlib, importlib.util, io, json, os, sys, zlib

TESTED_SHA256 = 'a93d4313f8208e633e521613b54cb35d69b904e46913b13398af1246b63944a9'


def load_reference(work):
    path = os.path.join(work, 'funrun_bibs.py')
    src = open(path, encoding='utf-8').read()
    sha = hashlib.sha256(src.rstrip('\n').encode()).hexdigest()
    spec = importlib.util.spec_from_file_location('funrun_bibs', path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod, sha


def glyph_table(face):
    """Per glyph id: the pen calls fontTools makes, and the exact BoundsPen box.
    Flat arrays: 0 m x y, 1 l x y, 2 c (three points), 3 h, 4 q (control point, end point).
    A quadratic is stored as fontTools hands it to the pen; the browser turns it into the
    cubic with BasePen's own formula, so the numbers written to the PDF are the same."""
    from fontTools.pens.basePen import BasePen

    class Rec(BasePen):
        def __init__(self, gs):
            super().__init__(gs)
            self.out = []

        def _moveTo(self, p):
            self.out += [0, p[0], p[1]]

        def _lineTo(self, p):
            self.out += [1, p[0], p[1]]

        def _curveToOne(self, a, b, c):
            self.out += [2, a[0], a[1], b[0], b[1], c[0], c[1]]

        def _qCurveToOne(self, a, b):
            self.out += [4, a[0], a[1], b[0], b[1]]

        def _closePath(self):
            self.out.append(3)

        def _endPath(self):
            pass

    num = lambda v: int(v) if float(v).is_integer() else v
    paths, bounds = [], []
    for g in face.order:
        pen = Rec(face.gs)
        face.gs[g].draw(pen)
        paths.append([num(v) for v in pen.out])
        b = face.bounds(g)
        bounds.append([num(v) for v in b] if b else None)
    return {'paths': paths, 'bounds': bounds, 'cap': face.cap(),
            'cmap': sorted(face.cmap.keys())}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--work', required=True)
    ap.add_argument('--hb-wasm', required=True)
    ap.add_argument('--out', required=True)
    a = ap.parse_args()
    fb, sha = load_reference(a.work)
    if sha != TESTED_SHA256:
        print('WARNING: funrun_bibs.py differs from the tested version', file=sys.stderr)
    import cairosvg, pikepdf

    layout = {k: getattr(fb, k) for k in (
        'FX0', 'FX1', 'FY0', 'FY1', 'FH', 'FYM', 'HX0', 'HX1', 'HCX', 'NUM_SIZE', 'NUM_X', 'NUM_BASE',
        'NAME_MAX_W', 'CORNER_SIZE', 'CORNER_BASE', 'ORDER_SIZE', 'BIB_SIZE', 'BIB_GAP')}
    layout['RED_CMYK'] = list(fb.RED_CMYK)
    layout['BG_RGB'] = list(fb.BG_RGB)

    flags = {}
    for country, fn in fb.FLAGS.items():
        ops = '\n'.join(fn())
        flags[country] = {'ops': ops, 'forms': sorted(f for f in fb.FORM_SOURCES if f'/{f} Do' in ops)}

    forms = {}
    for name in fb.FORM_SOURCES:
        svg = fb._form(name)[0]
        src = pikepdf.open(io.BytesIO(cairosvg.svg2pdf(bytestring=svg.encode())))
        page = src.pages[0]
        res = page.Resources
        assert list(res.keys()) == ['/ExtGState'], (name, list(res.keys()))
        gs = {}
        for k, v in res.ExtGState.items():
            gs[k[1:]] = {kk[1:]: (float(vv) if not isinstance(vv, (pikepdf.Name, bool)) else str(vv)) for kk, vv in v.items()}
        content = page.Contents.read_bytes()
        forms[name] = {'bbox': [float(v) for v in page.MediaBox], 'extgstate': gs, 'rawLength': len(content),
                       'deflated': base64.b64encode(zlib.compress(content, 9)).decode()}

    b64 = lambda p: base64.b64encode(open(p, 'rb').read()).decode()
    fonts = {}
    for key, path in (('outfit', fb.OUTFIT), ('rubik', fb.RUBIK)):
        face = fb.face(key)
        fonts[key] = dict(glyph_table(face), ttf=b64(path),
                          sha256=hashlib.sha256(open(path, 'rb').read()).hexdigest())

    assets = {'generatedFrom': 'fun-run-bib skill, funrun_bibs.py', 'scriptSha256': sha,
              'scriptIsTestedVersion': sha == TESTED_SHA256,
              'layout': layout, 'aliases': fb.ALIASES, 'palettes': fb.PALETTES,
              'countries': list(fb.FLAGS), 'flags': flags, 'forms': forms, 'fonts': fonts,
              'hbWasm': b64(a.hb_wasm)}
    body = json.dumps(assets, ensure_ascii=True, separators=(',', ':'))
    with open(a.out, 'w', encoding='utf-8') as f:
        f.write('/* Generated by tools/build_assets.py from the fun-run-bib skill script. Do not edit by hand. */\n')
        f.write('(function(g){g.FRB_ASSETS=' + body + ';})(typeof globalThis!=="undefined"?globalThis:this);\n')
    print(f"{a.out}: {os.path.getsize(a.out) / 1e6:.2f} MB; {len(flags)} flags, {len(forms)} forms; "
          + ', '.join(f"{k} {len(v['paths'])} glyphs" for k, v in fonts.items()))


if __name__ == '__main__':
    main()
