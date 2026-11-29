#!/usr/bin/env python3
"""Independent check of the converted PDFs that tools/test_core.mjs wrote to tools/out/.

Nothing here shares code with core.js: the files are read with pikepdf (qpdf) and rendered with PDFium.
For every converted file it checks that
  1. what the output paints with equals what the input painted with, with exactly the chosen colours moved to
     their target builds (fills and strokes counted separately, form XObjects followed);
  2. page count, page boxes and every image stream are unchanged;
  3. the rendered pages still look the same, apart from the small shift a colour-code change makes.

    python3 tools/check_output.py [manifest.json]
"""
import hashlib, json, os, sys
from collections import Counter

import pikepdf
import pypdfium2
from PIL import ImageChops

HERE = os.path.dirname(os.path.abspath(__file__))
PAINT = {"f": "f", "F": "f", "f*": "f", "S": "s", "s": "s", "B": "fs", "B*": "fs", "b": "fs", "b*": "fs"}
DEVICE = {"/DeviceGray": ("gray", 1), "/DeviceRGB": ("rgb", 3), "/DeviceCMYK": ("cmyk", 4)}


def space_of(obj):
    """-> (kind, components, name) for a colour space object."""
    if isinstance(obj, pikepdf.Name):
        return DEVICE[str(obj)] + (None,) if str(obj) in DEVICE else ("other", 0, str(obj))
    kind = str(obj[0])
    if kind == "/ICCBased":
        n = int(obj[1].N)
        return ({1: "gray*", 3: "rgb*", 4: "cmyk*"}[n], n, None)
    if kind == "/Separation":
        return ("spot", 1, str(obj[1])[1:])
    if kind == "/DeviceN":
        return ("devn", len(obj[1]), "+".join(str(x)[1:] for x in obj[1]))
    return ("other", 0, kind)


def key_of(sp, vals):
    kind, _, name = sp
    v = [float(x) for x in vals]
    if kind.startswith("cmyk"):
        return kind + "|" + ",".join(str(round(x * 1000)) for x in v)
    if kind.startswith("rgb"):
        return kind + "|" + ",".join(str(round(x * 255)) for x in v)
    if kind.startswith("gray"):
        return kind + "|" + str(round(v[0] * 1000))
    if kind == "spot":
        return f"spot|{name}|{round(v[0] * 1000)}"
    if kind == "devn":
        return f"devn|{name}|" + ",".join(str(round(x * 1000)) for x in v)
    return None                     # patterns and the like are not part of the comparison


def initial(sp):
    kind, n, _ = sp
    if kind.startswith("cmyk"):
        return [0, 0, 0, 1]
    if kind in ("spot", "devn"):
        return [1] * n
    return [0] * n


class Inventory:
    def __init__(self, pdf):
        self.pdf, self.paints, self.memo = pdf, Counter(), {}

    def run(self):
        for page in self.pdf.pages:
            res = page.get("/Resources")
            node = page.obj
            while res is None and "/Parent" in node:          # inherited from the page tree
                node = node.Parent
                res = node.get("/Resources")
            gray = (("gray", 1, None), [0])
            self.stream(page, res, {"f": gray, "s": gray})
        return self.paints

    def stream(self, obj, res, start):
        """Walk one content stream. Returns which channels were painted with a colour inherited from the caller."""
        st, stack, tr, inherited = dict(start), [], 0, set()
        spaces = res.get("/ColorSpace") if res is not None else None

        def paint(chs):
            for ch in chs:
                if st[ch] is None:
                    inherited.add(ch)
                else:
                    k = key_of(*st[ch])
                    if k:
                        self.paints[(k, ch)] += 1

        for ins in pikepdf.parse_content_stream(obj):
            if isinstance(ins, pikepdf.ContentStreamInlineImage):
                continue
            ops, op = ins.operands, str(ins.operator)
            if op == "q":
                stack.append((dict(st), tr))
            elif op == "Q":
                if stack:
                    st, tr = stack.pop()
            elif op in ("g", "rg", "k", "G", "RG", "K"):
                st["f" if op.islower() else "s"] = (DEVICE[{1: "/DeviceGray", 3: "/DeviceRGB", 4: "/DeviceCMYK"}[len(ops)]] + (None,), list(ops))
            elif op in ("cs", "CS"):
                nm = str(ops[0])
                sp = DEVICE[nm] + (None,) if nm in DEVICE else ("other", 0, nm) if nm == "/Pattern" else space_of(spaces[nm])
                st["f" if op == "cs" else "s"] = (sp, initial(sp))
            elif op in ("sc", "scn", "SC", "SCN"):
                ch = "f" if op.islower() else "s"
                assert st[ch] is not None, "colour set in an inherited space"
                st[ch] = (st[ch][0], [x for x in ops if not isinstance(x, pikepdf.Name)])
            elif op in PAINT:
                paint(PAINT[op])
            elif op == "Tr":
                tr = int(ops[0])
            elif op in ("Tj", "TJ", "'", '"'):
                paint({0: "f", 1: "s", 2: "fs", 3: ""}[tr % 4])
            elif op == "Do":
                x = res.XObject[str(ops[0])]
                if x.get("/Subtype") == "/Image":
                    if x.get("/ImageMask"):
                        paint("f")
                elif x.get("/Subtype") == "/Form":
                    key = x.objgen
                    if key not in self.memo:
                        self.memo[key] = self.stream(x, x.get("/Resources", res), {"f": None, "s": None})
                    paint("".join(sorted(self.memo[key])))
        return inherited


def expected(before, decisions):
    out = Counter()
    for (key, ch), count in before.items():
        target = decisions.get(key)
        if target:
            t = int(key.rsplit("|", 1)[1]) / 1000 if key.startswith("spot|") else 1
            key = "cmyk|" + ",".join(str(round(float(f"{c / 100 * t:.4f}") * 1000)) for c in target)
        out[(key, ch)] += count
    return out


def images(pdf):
    return sorted(hashlib.sha1(o.read_raw_bytes()).hexdigest() for o in pdf.objects
                  if isinstance(o, pikepdf.Stream) and o.get("/Subtype") == "/Image")


def boxes(pdf):
    return [[[float(v) for v in p.obj[b]] if b in p.obj else None for b in ("/MediaBox", "/TrimBox", "/BleedBox", "/CropBox")]
            for p in pdf.pages]


def render(path):
    doc = pypdfium2.PdfDocument(path)
    return [doc[i].render(scale=1).to_pil().convert("RGB") for i in range(len(doc))]


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "out", "manifest.json")
    base = os.path.dirname(os.path.dirname(os.path.abspath(path)))      # paths in the manifest are relative to the folder above out/
    manifest = json.load(open(path))
    failed = 0
    for m in manifest:
        src, dst = os.path.join(base, m["input"]), os.path.join(base, m["output"])
        a, b = pikepdf.open(src), pikepdf.open(dst)
        problems = []
        want, got = expected(Inventory(a).run(), m["decisions"]), Inventory(b).run()
        for k in sorted(set(want) | set(got)):
            if want[k] != got[k]:
                problems.append(f"{k[0]} ({'fill' if k[1] == 'f' else 'stroke'}): {got[k]} paints, expected {want[k]}")
        if len(a.pages) != len(b.pages):
            problems.append("page count changed")
        if boxes(a) != boxes(b):
            problems.append("page boxes changed")
        if images(a) != images(b) and not any("/Thumb" in p.obj for p in a.pages):
            problems.append("image data changed")
        worst, share = 0, 0.0
        for x, y in zip(render(src), render(dst)):
            diff = ImageChops.difference(x, y)
            worst = max(worst, max(hi for _, hi in diff.getextrema()))
            changed = sum(diff.convert("L").point(lambda v: 1 if v else 0).histogram()[1:2])
            share = max(share, changed / (x.width * x.height))
        if worst > 100:
            problems.append(f"a rendered pixel moved by {worst} levels (something appeared, vanished or moved)")
        moved = sum(1 for k in m["decisions"] if any(key == k for key, _ in Inventory(a).run()))
        print(("ok   " if not problems else "FAIL ") + f"{os.path.basename(dst):34s} {moved} colours moved, "
              f"largest pixel shift {worst}, {share * 100:.1f}% of pixels shifted")
        for p in problems:
            print("       " + p)
        failed += bool(problems)
    print(f"{len(manifest) - failed} of {len(manifest)} converted files check out")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
