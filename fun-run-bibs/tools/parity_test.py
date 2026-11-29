#!/usr/bin/env python3
"""Compare the web app's engine with the skill's Python script, bib for bib.

For each case both builders run on the same design and list, then every page is compared:
  - content streams, instruction by instruction (numbers to 4 decimals, as written)
  - pixels, rendered at 200 dpi (must be identical)
  - page dictionary, resources, document info and bookmarks

  python3 tools/parity_test.py --work WORKDIR --node-modules DIR [--template real_design.pdf] [--list list.csv]

WORKDIR is the skill's work folder (funrun_bibs.py, fonts/, ref/). Without --template a stand-in
design is generated (tools/make_test_template.py), once as one content stream and once as two.
"""
import argparse, csv, os, subprocess, sys, tempfile
import numpy as np
import pikepdf, pymupdf

HERE = os.path.dirname(os.path.abspath(__file__))
ROWS = [   # invented runners: every flag, long and short names, accents, apostrophes, stray spaces, alias spellings
    ('ORD0000101', 'MAYA', 'MALDIVES'), ('ORD0000101', 'LEO', 'MALDIVES'), ('ORD0000102', 'ZARA-7', 'PALESTINE'),
    ('ORD0000103', "KAI'LANI", 'SRILANKA'), ('ORD0000104', 'ALEXANDER THE GREAT', 'GREECE'),
    ('ORD0000105', 'WAVERLY TAYLOR-JONES', 'UK'), ('ORD0000106', 'Jo', 'QATAR'), ('ORD0000107', '  FINN   ', 'GERMANY'),
    ('ORD0000108', 'PRIYA', 'INDIA'), ('ORD0000109', 'CAMILLE', 'FRANCE'), ('ORD0000110', 'SVEN', 'NETHERLANDS'),
    ('ORD0000111', 'AYESHA', 'PAKISTAN'), ('ORD0000112', 'LUCÍA', 'SPAIN'), ('ORD0000113', 'MATTEO', 'ITALY'),
    ('ORD0000114', 'PUTRI', 'INDONESIA'), ('ORD0000115', 'JOÃO', 'PORTUGAL'), ('ORD0000116', 'BAYANI', 'PHILLIPINES'),
    ('ORD0000117', 'LI WEI', 'CHINA'), ('ORD0000118', 'AVA', 'SRI LANKA'), ('ORD0000119', 'TY', 'U.K.'),
    ('ORD0000120', 'WWWWWWWWWWWW', 'HOLLAND'), ('ORD0000121', 'A.J. O’NEIL', 'MALDIVES'),
    ('ORD 0000122', 'ÅSA ØYVIND', 'GERMANY'), ('ORD0000123', 'L', 'ITALY'), ('ORD0000124', 'AVERY TO', 'philippines'),
    ('ORD0000125', 'straße', 'germany'), ('ORD0000126', 'Félix & Zoë', 'France'), ('7', 'Y. T. V.', 'Uk'),
]


def fmt(v):
    if isinstance(v, pikepdf.Array):
        return '[' + ' '.join(fmt(x) for x in v) + ']'
    if isinstance(v, (pikepdf.Name, pikepdf.Operator)):
        return str(v)
    if isinstance(v, pikepdf.String):
        return repr(bytes(v))
    try:
        s = f"{float(v):.4f}".rstrip('0').rstrip('.')
        return '0' if s in ('-0', '') else s
    except (TypeError, ValueError):
        return str(v)


def instructions(page):
    return [' '.join([fmt(o) for o in operands] + [str(op)]) for operands, op in pikepdf.parse_content_stream(page)]


def pixels(page, dpi=200):
    x = page.get_pixmap(dpi=dpi, alpha=False)
    return np.frombuffer(x.samples, np.uint8).reshape(x.h, x.w, 3)


def describe(obj, depth=0):
    """A comparable outline of a PDF object: keys and scalar values, streams by length class."""
    if isinstance(obj, pikepdf.Stream):
        return ('stream', describe(pikepdf.Dictionary({k: v for k, v in obj.items() if k not in ('/Length', '/Filter', '/DecodeParms')}), depth))
    if isinstance(obj, pikepdf.Dictionary):
        if depth > 3:
            return ('dict', tuple(sorted(obj.keys())))
        return ('dict', tuple(sorted((k, describe(v, depth + 1)) for k, v in obj.items() if k != '/Parent')))
    if isinstance(obj, pikepdf.Array):
        return ('array', tuple(describe(v, depth + 1) for v in obj))
    return fmt(obj)


def compare(ref_path, js_path):
    problems = []
    a, b = pikepdf.open(ref_path), pikepdf.open(js_path)
    if len(a.pages) != len(b.pages):
        return [f"page count {len(a.pages)} vs {len(b.pages)}"]
    da, db = pymupdf.open(ref_path), pymupdf.open(js_path)
    for i, (pa, pb) in enumerate(zip(a.pages, b.pages)):
        ia, ib = instructions(pa), instructions(pb)
        if ia != ib:
            k = next((k for k, (x, y) in enumerate(zip(ia, ib)) if x != y), min(len(ia), len(ib)))
            problems.append(f"p{i + 1}: content differs at instruction {k} of {len(ia)}/{len(ib)}: "
                            f"{ia[k] if k < len(ia) else '(end)'}  |  {ib[k] if k < len(ib) else '(end)'}")
        xa, xb = pixels(da[i]), pixels(db[i])
        if xa.shape != xb.shape or (xa != xb).any():
            problems.append(f"p{i + 1}: {int((xa != xb).any(-1).sum()) if xa.shape == xb.shape else 'size'} pixels differ at 200 dpi")
        ka = {k: describe(v) for k, v in pa.obj.items() if k not in ('/Contents', '/Parent')}
        kb = {k: describe(v) for k, v in pb.obj.items() if k not in ('/Contents', '/Parent')}
        if ka != kb:
            diff = sorted(k for k in set(ka) | set(kb) if ka.get(k) != kb.get(k))
            problems.append(f"p{i + 1}: page dictionary differs in {diff}")
    ia, ib = {k: str(v) for k, v in a.docinfo.items()}, {k: str(v) for k, v in b.docinfo.items()}
    if ia != ib:
        problems.append(f"document info differs: {ia} vs {ib}")
    marks = []
    for pdf in (a, b):
        with pdf.open_outline() as ol:
            pages = {p.objgen: n for n, p in enumerate(pdf.pages)}
            marks.append([(it.title, pages.get(it.destination[0].objgen), str(it.destination[1])) for it in ol.root])
    if marks[0] != marks[1]:
        problems.append('bookmarks differ')
    if '/Metadata' in b.Root:
        problems.append('XMP metadata still present')
    if any('/PieceInfo' in p.obj or '/Font' in p.Resources for p in b.pages):
        problems.append('private data or live fonts present')
    sa, sb = os.path.getsize(ref_path), os.path.getsize(js_path)
    if sb > sa * 1.25 + 20000:
        problems.append(f"file much larger than the reference ({sb} vs {sa} bytes): unused objects kept?")
    return problems


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--work', required=True)
    ap.add_argument('--node-modules', required=True)
    ap.add_argument('--template', help='a real design to test with, instead of the stand-ins')
    ap.add_argument('--list', help='a real cleaned list (csv) to test with, instead of the invented one')
    ap.add_argument('--start', type=int, default=6118)
    ap.add_argument('--keep', help='folder to keep the built PDFs in')
    a = ap.parse_args()
    tmp = a.keep or tempfile.mkdtemp(prefix='bib-parity-')
    os.makedirs(tmp, exist_ok=True)
    ref_script = os.path.join(a.work, 'funrun_bibs.py')
    env = dict(os.environ, NODE_PATH=a.node_modules)
    lst = a.list
    if not lst:
        lst = os.path.join(tmp, 'list.csv')
        with open(lst, 'w', newline='', encoding='utf-8') as f:
            w = csv.writer(f)
            w.writerow(['Order Number', 'Bib Name', 'Country'])
            w.writerows(ROWS)
    templates = []
    if a.template:
        templates.append(('design', a.template))
    else:
        for tag, extra in (('one-stream', []), ('two-streams', ['--split'])):
            t = os.path.join(tmp, f'template-{tag}.pdf')
            subprocess.run([sys.executable, os.path.join(HERE, 'make_test_template.py'), '--work', a.work, '--out', t] + extra,
                           check=True, capture_output=True)
            templates.append((tag, t))
    failed = 0
    if not a.template:      # the typeface check must reach the same verdict in both builders
        import json
        for tag, extra, want in (('plain fonts', [], False), ('symbolic fonts', ['--symbolic'], False), ('wrong font', ['--wrong-font'], True)):
            t = os.path.join(tmp, f"template-{tag.replace(' ', '-')}.pdf")
            subprocess.run([sys.executable, os.path.join(HERE, 'make_test_template.py'), '--work', a.work, '--out', t] + extra,
                           check=True, capture_output=True)
            py = subprocess.run([sys.executable, ref_script, 'check', '--template', t, '--list', lst, '--start', str(a.start)],
                                capture_output=True, text=True).stdout
            py_bad = sorted(l.split("glyph ")[1].split()[0].strip("'") for l in py.splitlines() if l.startswith('FONT MISMATCH'))
            js = json.loads(subprocess.run(['node', os.path.join(HERE, 'build_js.mjs'), '--inspect', t], capture_output=True,
                                           text=True, env=env, check=True).stdout)
            js_bad = sorted(m.split('glyph ')[1].split()[0].strip('"') for m in js.get('fontProblems', ['glyph ?']))
            ok = py_bad == js_bad and bool(py_bad) == want and 'error' not in js
            print(f"{'ok  ' if ok else 'FAIL'}  typeface check, {tag}: Python flags {py_bad or 'nothing'}, the page flags {js_bad or 'nothing'}")
            failed += not ok
    for tag, t in templates:
        for red_name, red in (('fabric red', '0.04,1,1,0.11'), ('paper red', '0,1,1,0')):
            ref = os.path.join(tmp, f'ref-{tag}-{red_name.split()[0]}.pdf')
            js = os.path.join(tmp, f'js-{tag}-{red_name.split()[0]}.pdf')
            subprocess.run([sys.executable, ref_script, 'build', '--template', t, '--list', lst, '--start', str(a.start),
                            '--red', red, '--out', ref], check=True, capture_output=True)
            subprocess.run(['node', os.path.join(HERE, 'build_js.mjs'), t, lst, str(a.start), js, red], check=True,
                           capture_output=True, env=env)
            problems = compare(ref, js)
            n = len(pikepdf.open(ref).pages)
            print(f"{'FAIL' if problems else 'ok  '}  {tag}, {red_name}: {n} bibs"
                  + (f", {os.path.getsize(ref)} vs {os.path.getsize(js)} bytes" if not problems else ''))
            for p in problems[:12]:
                print('      ', p)
            failed += bool(problems)
    print('built files in', tmp)
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
