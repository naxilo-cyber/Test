#!/usr/bin/env python3
"""Ooredoo brand kit: official logo artwork, palette, fonts and the guideline's layout maths.
Extracted from the OoredooBrand skill - do not retype it (the logo data is checksum-guarded).
Lengths are in the caller's canvas unit (the canvas helpers work in millimetres); font metrics are fractions of
the font size. Needs reportlab + fonttools; better with uharfbuzz (kerning), pypdfium2 (PNG export), pikepdf
(tidy_pdf, audit of PDFs) and skia-pathops (cleaner outlines)."""
import hashlib, io, math, os, re, shutil, struct, subprocess, sys, types, zipfile, zlib

MM, PT = 72 / 25.4, 25.4 / 72  # points per mm, mm per point

# ---- colour (guideline p38). Handles are for code only; quote Pantone numbers to people.
PALETTE = {  # handle: (Pantone C/U, CMYK %, RGB, HEX)
    "red":     ("2035",          (0, 97, 100, 0),   (237, 28, 36),   "#ED1C24"),  # primary
    "white":   ("White",         (0, 0, 0, 0),      (255, 255, 255), "#FFFFFF"),  # primary
    "black":   ("Process Black", (40, 40, 40, 100), (0, 0, 0),       "#000000"),  # secondary from here down
    "coral":   ("178",           (0, 70, 58, 0),    (255, 88, 93),   "#FF585D"),
    "crimson": ("711",           (0, 97, 75, 0),    (203, 44, 48),   "#CB2C30"),
    "teal":    ("333",           (60, 0, 35, 0),    (60, 219, 192),  "#3CDBC0"),
    "sage":    ("564",           (49, 0, 28, 0),    (134, 200, 188), "#86C8BC"),
    "pink":    ("212",           (0, 78, 8, 0),     (240, 78, 152),  "#F04E98"),
    "blush":   ("2338",          (0, 49, 32, 0),    (240, 148, 145), "#F09491"),
    "yellow":  ("109",           (0, 9, 100, 0),    (255, 209, 0),   "#FFD100"),
    "gold":    ("7406",          (0, 20, 100, 2),   (241, 196, 0),   "#F1C400"),
    "blue":    ("2728",          (90, 68, 0, 0),    (0, 71, 187),    "#0047BB"),
    "navy":    ("2766",          (100, 100, 6, 60), (20, 27, 77),    "#141B4D"),
}
PAIRS = [("coral", "crimson"), ("teal", "sage"), ("pink", "blush"), ("yellow", "gold"), ("blue", "navy")]
HEX = {k: v[3] for k, v in PALETTE.items()}


PAPER = {"red": (0, 100, 100, 0)}  # house rule: paper prints always build red as C0 M100 Y100 K0 (guideline: 0, 97, 100, 0)


def cmyk(name, paper=True):
    """Print colour (ReportLab colour): the guideline's CMYK build, except where the house rule for paper prints
    overrides it (PAPER: red is C0 M100 Y100 K0). paper=False gives the guideline build, for other substrates."""
    from reportlab.lib.colors import CMYKColor
    build = PAPER.get(name, PALETTE[name][1]) if paper else PALETTE[name][1]
    return CMYKColor(*[v / 100 for v in build])


def rgb(name):
    """Screen / office colour (ReportLab colour)."""
    from reportlab.lib.colors import HexColor
    return HexColor(HEX[name])


# ---- logo: the official artwork (guideline p8-13) and the icon cut from it (p18-22)
LOGO_W, LOGO_H, O_UNIT = 3475.36, 677.34, 498.27   # ink width, ink height and the letter 'o', in logo units
K = O_UNIT / LOGO_W                                # clear space / logo width = 0.1434
ASPECT = LOGO_H / LOGO_W                           # logo height / logo width = 0.1949
ICON_BOX = (2810.42, 53.51, 664.94, 623.70)        # icon = the final 'o' + dot: x, y, w, h inside the logo
ICON_K = O_UNIT / 2 / ICON_BOX[2]                  # icon clear space (half an 'o') / icon width = 0.3747
LOGO = [  # nine shapes, left to right: o o r e e d o o and the dot; y axis down; fill even-odd
    "M249.28 287.91 C171.94 287.91 109.03 350.78 109.03 428.09 C109.03 505.42 171.94 568.29 249.28 568.29 C326.52 568.29 389.40 505.42 389.40 428.09 C389.40 350.78 326.52 287.91 249.28 287.91 Z M249.28 677.21 L249.28 677.21 C111.82 677.21 0.00 565.45 0.00 428.09 C0.00 290.70 111.82 178.94 249.28 178.94 C386.58 178.94 498.30 290.70 498.30 428.09 C498.30 565.45 386.58 677.21 249.28 677.21",
    "M746.00 287.91 C668.71 287.91 605.82 350.78 605.82 428.09 C605.82 505.42 668.71 568.29 746.00 568.29 C823.20 568.29 886.04 505.42 886.04 428.09 C886.04 350.78 823.20 287.91 746.00 287.91 Z M746.00 677.21 L746.00 677.21 C608.55 677.21 496.73 565.45 496.73 428.09 C496.73 290.70 608.55 178.94 746.00 178.94 C883.29 178.94 994.98 290.70 994.98 428.09 C994.98 565.45 883.29 677.21 746.00 677.21",
    "M1219.96 178.72 C1176.46 182.63 1136.37 201.45 1102.31 229.52 L1102.31 211.42 C1102.31 197.19 1090.74 185.60 1076.50 185.60 L1021.57 185.60 C1006.99 185.60 995.14 197.46 995.14 212.03 L995.14 509.41 L995.22 509.41 L995.22 650.07 C995.22 664.29 1006.80 675.89 1021.03 675.89 L1075.96 675.89 C1090.54 675.89 1102.40 664.03 1102.40 649.45 L1104.74 421.73 C1104.74 347.47 1157.52 292.89 1227.88 285.65 C1275.42 280.64 1319.85 299.78 1348.93 333.52 L1418.31 257.07 C1370.52 202.38 1299.70 171.55 1219.96 178.72",
    "M1447.41 375.38 C1468.79 322.25 1519.74 287.95 1577.13 287.95 C1634.66 287.95 1685.55 322.39 1706.59 375.72 L1707.22 377.26 L1446.74 376.95 Z Z M1671.06 546.65 L1671.06 546.65 C1649.36 560.01 1622.39 568.03 1593.96 568.79 L1587.74 568.94 C1575.10 568.94 1562.53 567.80 1550.38 565.55 C1508.71 557.55 1473.30 531.18 1453.18 493.20 L1445.69 475.03 L1821.72 475.22 C1824.94 458.88 1826.30 444.71 1826.30 428.05 C1826.30 287.37 1709.12 173.50 1567.29 179.00 C1436.17 184.07 1329.05 294.73 1327.97 425.94 C1326.90 553.95 1422.40 661.47 1549.20 675.53 L1557.16 676.18 L1562.97 676.59 C1570.18 677.08 1577.61 677.34 1585.69 677.34 C1588.61 677.34 1591.34 677.27 1594.35 677.09 C1666.06 675.23 1724.41 653.20 1768.34 611.69 C1737.21 590.89 1693.91 561.93 1671.06 546.65",
    "M1735.93 623.41 L1670.86 586.37 C1660.02 580.20 1652.26 561.58 1660.84 553.04 L1681.09 540.10 C1689.67 534.17 1697.11 534.36 1704.46 538.42 L1771.36 575.32 C1782.71 581.59 1784.79 596.89 1775.43 605.31 L1757.68 621.29 C1751.79 626.60 1743.03 627.45 1735.93 623.41",
    "M2065.50 568.29 C1987.55 568.29 1924.31 504.26 1925.48 425.93 C1926.60 351.61 1989.11 289.00 2063.44 287.92 C2141.70 286.79 2205.77 350.09 2205.77 428.07 C2205.77 505.42 2142.83 568.29 2065.50 568.29 Z M2314.99 67.88 L2314.99 67.88 L2315.03 41.12 C2315.05 41.12 2314.98 23.21 2314.99 23.21 L2314.99 30.14 C2314.99 13.49 2301.50 0.00 2284.86 0.00 L2235.90 0.00 C2219.26 0.00 2205.77 13.49 2205.77 30.14 L2205.77 24.44 C2205.77 24.42 2205.53 42.32 2205.65 42.30 L2205.42 222.02 L2195.37 215.81 C2125.11 172.39 2035.50 165.94 1955.63 204.24 C1878.06 241.41 1825.24 318.75 1817.29 404.40 C1803.54 552.39 1920.18 677.22 2065.50 677.22 C2202.77 677.22 2314.47 565.46 2314.47 428.07 L2314.94 102.51 C2314.94 102.35 2314.99 84.28 2314.99 84.12 Z",
    "M2563.32 287.91 C2486.02 287.91 2423.19 350.78 2423.19 428.09 C2423.19 505.42 2486.02 568.29 2563.32 568.29 C2640.55 568.29 2703.37 505.42 2703.37 428.09 C2703.37 350.78 2640.55 287.91 2563.32 287.91 Z M2563.32 677.21 L2563.32 677.21 C2425.87 677.21 2314.07 565.45 2314.07 428.09 C2314.07 290.70 2425.87 178.94 2563.32 178.94 C2700.67 178.94 2812.43 290.70 2812.43 428.09 C2812.43 565.45 2700.67 677.21 2563.32 677.21",
    "M3059.66 287.91 C2982.37 287.91 2919.53 350.78 2919.53 428.09 C2919.53 505.42 2982.37 568.29 3059.66 568.29 C3136.89 568.29 3199.72 505.42 3199.72 428.09 C3199.72 350.78 3136.89 287.91 3059.66 287.91 Z M3059.66 677.21 L3059.66 677.21 C2922.22 677.21 2810.42 565.45 2810.42 428.09 C2810.42 290.70 2922.22 178.94 3059.66 178.94 C3197.02 178.94 3308.77 290.70 3308.77 428.09 C3308.77 565.45 3197.02 677.21 3059.66 677.21",
    "M3475.36 144.01 C3475.36 193.99 3434.85 234.52 3384.86 234.52 C3334.88 234.52 3294.36 193.99 3294.36 144.01 C3294.36 94.02 3334.88 53.51 3384.86 53.51 C3434.85 53.51 3475.36 94.02 3475.36 144.01",
]
assert hashlib.sha1("".join(LOGO).encode()).hexdigest()[:12] == "14a401e1d46b", \
    "Logo data is damaged: extract this file from the skill's SKILL.md again instead of retyping it."


def _art(icon):
    return (LOGO[-2:], ICON_BOX) if icon else (LOGO, (0.0, 0.0, LOGO_W, LOGO_H))


def logo_svg(fill="#ED1C24", icon=False, width_mm=None):
    """The logo (or icon) as a standalone SVG string in one flat colour."""
    shapes, (bx, by, bw, bh) = _art(icon)
    size = f' width="{width_mm:.3f}mm" height="{width_mm * bh / bw:.3f}mm"' if width_mm else ""
    paths = "".join(f'<path fill-rule="evenodd" d="{d}"/>' for d in shapes)
    return f'<svg xmlns="http://www.w3.org/2000/svg"{size} viewBox="{bx} {by} {bw} {bh}"><g fill="{fill}">{paths}</g></svg>'


def draw_logo(c, x, y, width, color, icon=False):
    """Draw the artwork on a ReportLab canvas: (x, y) = lower-left of the ink (y up), width = ink width,
    color = a ReportLab colour such as cmyk("red"). Returns the ink height."""
    from reportlab.pdfgen.canvas import FILL_EVEN_ODD
    shapes, (bx, by, bw, bh) = _art(icon)
    s = width / bw
    c.saveState()
    c.setFillColor(color)
    for d in shapes:
        p = c.beginPath()
        for op, args in re.findall(r"([MLCZ])([^MLCZ]*)", d):
            v = [float(n) for n in args.split()]
            q = [(x + (v[i] - bx) * s, y + (by + bh - v[i + 1]) * s) for i in range(0, len(v), 2)]
            if op == "M":
                p.moveTo(*q[0])
            elif op == "L":
                p.lineTo(*q[0])
            elif op == "C":
                p.curveTo(*q[0], *q[1], *q[2])
            else:
                p.close()
        c.drawPath(p, stroke=0, fill=1, fillMode=FILL_EVEN_ODD)
    c.restoreState()
    return width * bh / bw


def place_logo(W, H, rtl=False, min_w=None, scale=1.0):
    """Primary placement (p9-10): 2 columns when the layout is vertical or square, 3 when horizontal; the logo plus
    one 'o' of clear space on every side fills the bottom of the right column (left column when rtl).
    min_w: 14 on a mm layout, 90 on a px layout. scale=0.5 gives the smaller logo for a deck's content slides; it
    keeps the full-size logo's outer margins. Returns .w .h (ink size) .o (this logo's clear space) .m (page margin =
    the full-size clear space) .x .y (lower-left of the ink, y up) .y_top (top of the ink measured down from the top
    edge - Word, PowerPoint, HTML) .col .cols."""
    cols = 3 if W > 1.1 * H else 2
    full = W / cols / (1 + 2 * K)
    w = max(full * scale, min_w or 0)
    o, h = K * w, ASPECT * w
    m = max(K * full, o)
    return types.SimpleNamespace(cols=cols, col=W / cols, w=w, h=h, o=o, m=m, x=m if rtl else W - m - w, y=m, y_top=H - m - h)


# ---- fonts (guideline p54): Outfit for headlines, Rubik for everything else; both are open (OFL) Google fonts
WEIGHTS = {"Outfit-Bold": 700, "Outfit-ExtraBold": 800, "Outfit-Black": 900,
           "Rubik-Regular": 400, "Rubik-SemiBold": 600, "Rubik-Bold": 700}
FONT_URL = "https://raw.githubusercontent.com/google/fonts/main/ofl/{0}/{1}%5Bwght%5D.ttf"


def fonts(dest="brand_fonts", install=False):
    """Fetch the fonts as static TTFs; returns {"Outfit-ExtraBold": path, ...}. install=True also copies them to
    ~/.fonts so LibreOffice previews of Word / PowerPoint files use them."""
    os.makedirs(dest, exist_ok=True)
    out = {n: os.path.join(dest, n + ".ttf") for n in WEIGHTS}
    if not all(os.path.exists(p) for p in out.values()):
        errors = []
        for source in (_fonts_google, _fonts_npm):
            try:
                source(dest, out)
                break
            except Exception as e:  # blocked network, missing tool ...
                errors.append(f"{source.__name__}: {e}")
        else:
            raise RuntimeError("Could not fetch Outfit / Rubik (" + "; ".join(errors) + "). Ask the user to attach the "
                               f"font files and save them in {dest} as " + ", ".join(n + ".ttf" for n in WEIGHTS))
    if install:
        home = os.path.expanduser("~/.fonts")
        os.makedirs(home, exist_ok=True)
        for p in out.values():
            shutil.copy(p, home)
        subprocess.run(["fc-cache", "-f"], capture_output=True)
    return out


def _fonts_google(dest, out):
    from fontTools.ttLib import TTFont
    from fontTools.varLib import instancer
    try:
        import pathops  # noqa: F401 - skia-pathops lets the instancer merge overlapping contours
        overlap = instancer.OverlapMode.REMOVE
    except ImportError:
        overlap = instancer.OverlapMode.KEEP_AND_SET_FLAGS
    for family in ("Outfit", "Rubik"):
        data = subprocess.run(["curl", "-fsSL", "--max-time", "90", FONT_URL.format(family.lower(), family)],
                              capture_output=True, check=True).stdout
        for name, weight in WEIGHTS.items():
            if name.startswith(family):
                font = TTFont(io.BytesIO(data))
                instancer.instantiateVariableFont(font, {"wght": weight}, inplace=True, updateFontNames=True, overlap=overlap)
                font.save(out[name])


def _fonts_npm(dest, out):
    """Fallback source: Latin-subset static files from the @fontsource packages on the npm registry."""
    import glob, tarfile
    from fontTools.ttLib import TTFont
    subprocess.run(["npm", "pack", "--silent", "@fontsource/outfit", "@fontsource/rubik"], cwd=dest, check=True,
                   capture_output=True, timeout=240)
    for name, weight in WEIGHTS.items():
        family = name.split("-")[0].lower()
        with tarfile.open(glob.glob(os.path.join(dest, f"fontsource-{family}-*.tgz"))[0]) as tar:
            font = TTFont(io.BytesIO(tar.extractfile(f"package/files/{family}-latin-{weight}-normal.woff").read()))
        font.flavor = None
        font.save(out[name])
    for tgz in glob.glob(os.path.join(dest, "fontsource-*.tgz")):
        os.remove(tgz)


class Face:
    """One font file as outlines: measure text and draw it converted to curves, so print files carry no fonts.
    Metrics (fractions of the font size): cap, xh, asc, desc, stem = width of the capital I, o = width of the
    capital O, bar = thickness of the T cross-bar, dot = how far the dot of the i rises above the x-height."""

    def __init__(self, path):
        from fontTools.ttLib import TTFont
        self.path, self.tt = path, TTFont(path)
        self.upm = self.tt["head"].unitsPerEm
        self.gs, self.cmap, self.order = self.tt.getGlyphSet(), self.tt.getBestCmap(), self.tt.getGlyphOrder()
        try:
            import uharfbuzz as hb
            self._hb, self._hbfont = hb, hb.Font(hb.Face(open(path, "rb").read()))
        except ImportError:
            self._hb = None  # still works, but unkerned: pip install uharfbuzz
        H, x, I, O, d, p, i = (self._box(ch) for ch in "HxIOdpi")
        self.cap, self.xh, self.asc, self.desc = H[3], x[3], d[3], -p[1]
        self.stem, self.o, self.dot = I[2] - I[0], O[2] - O[0], i[3] - x[3]
        T = self._points("T")
        arm = [py for px, py in T if px < min(T)[0] + 0.12 * (max(T)[0] - min(T)[0])]
        self.bar = max(arm) - min(arm)
        self.vv, self._vw = 0.0, {self.cmap[ord("V")], self.cmap[ord("W")]}
        if self._hb:  # Outfit kerns V V so tightly that VVIP reads as WIP: such pairs are set unkerned with a little air
            pull = self.tt["hmtx"][self.cmap[ord("V")]][0] - self._shape("VV").glyph_positions[0].x_advance
            self.vv = pull / self.upm + 0.03 if pull > 0 else 0.0

    def _box(self, ch):
        from fontTools.pens.boundsPen import BoundsPen
        pen = BoundsPen(self.gs)
        self.gs[self.cmap[ord(ch)]].draw(pen)
        return [v / self.upm for v in pen.bounds or (0, 0, 0, 0)]

    def _points(self, ch):
        from fontTools.pens.recordingPen import DecomposingRecordingPen
        pen = DecomposingRecordingPen(self.gs)
        self.gs[self.cmap[ord(ch)]].draw(pen)
        return [(pt[0] / self.upm, pt[1] / self.upm) for _, args in pen.value for pt in args if pt]

    def _shape(self, text):
        buf = self._hb.Buffer()
        buf.add_str(text)
        buf.guess_segment_properties()
        self._hb.shape(self._hbfont, buf, {"kern": True, "liga": True})
        return buf

    def _run(self, text, track=0.0):
        """[(glyph name, x, y)] in font units; kerned when uharfbuzz is present. track = extra spacing in em."""
        out, x, before = [], 0.0, None
        if self._hb:
            buf = self._shape(text)
            for info, pos in zip(buf.glyph_infos, buf.glyph_positions):
                name = self.order[info.codepoint]
                if self.vv and before and before[0] in self._vw and name in self._vw:
                    x = before[1] + self.tt["hmtx"][before[0]][0] + (0.03 + track) * self.upm
                out.append((name, x + pos.x_offset, pos.y_offset))
                before = (name, x)
                x += pos.x_advance + track * self.upm
        else:
            for ch in text:
                g = self.cmap.get(ord(ch), ".notdef")
                out.append((g, x, 0))
                x += self.tt["hmtx"][g][0] + track * self.upm
        return out

    def ink(self, text, size, track=0.0):
        """Ink box (left, bottom, right, top) of the text at this size, relative to the pen origin on the baseline."""
        from fontTools.pens.boundsPen import BoundsPen
        box = None
        for g, gx, gy in self._run(text, track):
            pen = BoundsPen(self.gs)
            self.gs[g].draw(pen)
            if pen.bounds:
                b = (pen.bounds[0] + gx, pen.bounds[1] + gy, pen.bounds[2] + gx, pen.bounds[3] + gy)
                box = b if box is None else (min(box[0], b[0]), min(box[1], b[1]), max(box[2], b[2]), max(box[3], b[3]))
        return tuple(v * size / self.upm for v in box or (0, 0, 0, 0))

    def width(self, text, size, track=0.0):
        left, _, right, _ = self.ink(text, size, track)
        return right - left

    def draw(self, c, text, x, y, size, color, align="left", track=0.0):
        """Outlined text on a ReportLab canvas. The INK starts at x ("left"), is centred on x ("center") or ends at x
        ("right"), so edges meet margins exactly. y = baseline, size = font size in canvas units (points * PT on a
        millimetre canvas). Returns the ink's (left, right)."""
        from fontTools.pens.basePen import BasePen
        from reportlab.pdfgen.canvas import FILL_NON_ZERO
        left, _, right, _ = self.ink(text, size, track)
        x0 = x - {"left": left, "center": (left + right) / 2, "right": right}[align]
        k, path = size / self.upm, c.beginPath()

        class Pen(BasePen):  # glyph outline -> canvas path
            _moveTo = lambda self, p: path.moveTo(*self.at(p))
            _lineTo = lambda self, p: path.lineTo(*self.at(p))
            _curveToOne = lambda self, a, b, p: path.curveTo(*self.at(a), *self.at(b), *self.at(p))
            _closePath = lambda self: path.close()

        for g, gx, gy in self._run(text, track):
            pen = Pen(self.gs)
            pen.at = lambda p, gx=gx, gy=gy: (x0 + (p[0] + gx) * k, y + (p[1] + gy) * k)
            self.gs[g].draw(pen)
        c.saveState()
        c.setFillColor(color)
        c.drawPath(path, stroke=0, fill=1, fillMode=FILL_NON_ZERO)
        c.restoreState()
        return x0 + left, x0 + right

    def wrap(self, text, size, max_w):
        """Greedy word wrap to a measure; returns the lines."""
        lines, cur = [], ""
        for word in text.split():
            trial = (cur + " " + word).strip()
            if cur and self.width(trial, size) > max_w:
                lines.append(cur)
                cur = word
            else:
                cur = trial
        return lines + ([cur] if cur else [])

    def pitch(self, size, kind="headline"):
        """Baseline-to-baseline distance the guideline asks for (p55). "headline": lines sit one capital-I width apart.
        "sub": the descender-to-ascender gap is the point height of the i. "body": that gap is the x-height."""
        if kind == "headline":
            return (self.cap + self.stem) * size
        return (self.asc + self.desc + (self.dot if kind == "sub" else self.xh)) * size

    def circle_d(self, size):
        """Largest circle allowed beside a headline of this size: two capital O's wide (p56)."""
        return 2 * self.o * size


# ---- headline + circle system (guideline p55-56, p66-70)
def headline_stack(face, lines, size, x, top, circle=True, overlap=1.0, right_limit=None):
    """Uppercase headline with its circle in the guideline's 'Up' placement: lines one capital-I apart, ink starting
    at x; the circle right of line 1 with its right edge on the widest later line, dipping into line 2 by the T
    cross-bar at most (overlap 1.0 = that maximum, 0 = just touching). A one-line headline gets its circle at the
    same height beside it. top = highest point of the group (the top of the circle when there is one), y up.
    Returns .baselines .pitch .widths .right .bottom and .circle = (cx, cy, d), which is None when circle is False
    or the circle would pass right_limit."""
    pitch, d = face.pitch(size), face.circle_d(size)
    widths = [face.width(s, size) for s in lines]
    use = bool(circle)
    left = max(x + widths[0] + 0.06 * size, x + max(widths[1:], default=0) - d) if use else 0
    if use and right_limit is not None and left + d > right_limit + 1e-6:
        use = False
    cap_top = top - d + overlap * face.bar * size + pitch if use else top
    baselines = [cap_top - face.cap * size - i * pitch for i in range(len(lines))]
    return types.SimpleNamespace(baselines=baselines, pitch=pitch, widths=widths, bottom=baselines[-1],
                                 circle=(left + d / 2, top - d / 2, d) if use else None,
                                 right=max([x + w for w in widths] + ([left + d] if use else [])))


def fit_headline(face, lines, x, right_limit, circle=True, overlap=1.0):
    """Largest font size at which the headline (and its circle, when asked for) stays left of right_limit."""
    low, high = 0.0, float(right_limit - x)
    for _ in range(40):
        mid = (low + high) / 2
        fits = headline_stack(face, lines, mid, x, 0, circle, overlap).right <= right_limit
        low, high = (mid, high) if fits else (low, mid)
    return low


def callout(c, cx, cy, d, rows, fill, ink, fit=0.78, gap=0.32, join=0.06):
    """Call-out circle (p56, p67-69). rows = [(face, text, size), ...] top to bottom: Rubik Bold sentence case for
    the hero line, Rubik Regular for a secondary line, four words at most in total. text may be a list of (piece,
    scale) to set a currency code or unit smaller than the figure, as the guideline does: [("MVR", 0.6), ("499", 1)].
    The sizes only set proportions: the group is centred and scaled until its farthest corner reaches `fit` of the
    radius (guideline examples: 0.67-0.83); join = space between pieces as a share of the row size (tight, as shown).
    Red circle + white type on white or secondary colours; black circle + white type only on red.
    Returns the scale applied to the sizes. With c=None nothing is drawn, which gives the font sizes for a native
    PowerPoint ellipse: size x scale, in the unit d was given in."""
    if c is not None:
        c.saveState()
        c.setFillColor(fill)
        c.circle(cx, cy, d / 2, stroke=0, fill=1)
        c.restoreState()

    def row(face, text, size):  # -> [(piece, size, x of its ink)], width, lowest ink, highest ink
        x, low, high, pieces = 0.0, 0.0, 0.0, []
        for piece, scale in [(text, 1.0)] if isinstance(text, str) else text:
            left, bottom, right, top = face.ink(piece, size * scale)
            pieces.append((piece, size * scale, x))
            x += right - left + join * size
            low, high = min(low, bottom), max(high, top)
        return pieces, x - join * size, low, high

    def measure(k):
        laid = [row(f, t, s * k) for f, t, s in rows]
        heights = [high - low for _, _, low, high in laid]
        space = gap * min(s for _, _, s in rows) * k
        y, tops = (sum(heights) + space * (len(rows) - 1)) / 2, []
        for h in heights:
            tops.append(y)
            y -= h + space
        return laid, tops, max(math.hypot(r[1] / 2, max(abs(t), abs(t - h))) for r, t, h in zip(laid, tops, heights))

    k = fit * d / 2 / measure(1.0)[2]
    laid, tops, _ = measure(k)
    for (face, _, _), (pieces, width, _, high), top in zip(rows, laid, tops):
        for piece, size, x in pieces if c is not None else []:
            face.draw(c, piece, cx - width / 2 + x, cy + top - high, size, ink)
    return k


def tagline(c, cx, cy, d, outfit_bold, fill, ink):
    """'UPGRADE YOUR WORLD' in its circle, rebuilt to the proportions of the artwork shown on p56/p67/p70. The
    guideline asks for the supplied tagline artwork: prefer that when the user has it, and say when this rebuild
    was used. outfit_bold = Face(fonts()["Outfit-Bold"])."""
    c.saveState()
    c.setFillColor(fill)
    c.circle(cx, cy, d / 2, stroke=0, fill=1)
    c.restoreState()
    size = 0.114 * d / outfit_bold.cap
    for i, word in enumerate(("UPGRADE", "YOUR", "WORLD")):
        outfit_bold.draw(c, word, cx, cy + d / 2 - (0.447 + 0.145 * i) * d, size, ink, align="center")


# ---- output helpers
def print_canvas(path, w_mm, h_mm, bleed_mm=3.0):
    """ReportLab canvas for print: units are mm, origin = lower-left TRIM corner, page = trim + bleed with TrimBox
    and BleedBox set. Paint backgrounds from -bleed to size + bleed. After showPage() repeat
    `c.scale(MM, MM); c.translate(bleed_mm, bleed_mm)`."""
    from reportlab.pdfgen import canvas
    W, H, b = (w_mm + 2 * bleed_mm) * MM, (h_mm + 2 * bleed_mm) * MM, bleed_mm * MM
    c = canvas.Canvas(path, pagesize=(W, H), pageCompression=1)
    c.setTrimBox((b, b, W - b, H - b))
    c.setBleedBox((0, 0, W, H))
    c.scale(MM, MM)
    c.translate(bleed_mm, bleed_mm)
    return c


def cut_contour(c):
    """Set the stroke to the 'CutContour' spot colour (0.25 pt, overprint) that print-and-cut machines look for.
    Stroke the cut path after this, last on the page."""
    from reportlab.lib.colors import CMYKColorSep
    c.setStrokeColor(CMYKColorSep(0, 1, 0, 0, spotName="CutContour"))
    c.setStrokeOverprint(True)
    c.setLineWidth(0.25 * PT)


def tidy_pdf(path):
    """Remove ReportLab's unused default-font stub so an all-outline file lists no fonts in preflight."""
    import pikepdf
    with pikepdf.open(path, allow_overwriting_input=True) as pdf:
        for page in pdf.pages:
            ops = list(pikepdf.parse_content_stream(page))
            if not any(str(op) in ("Tj", "TJ", "'", '"') for _, op in ops):
                keep = [(a, op) for a, op in ops if str(op) not in ("BT", "ET", "Tf", "TL")]
                page.Contents = pdf.make_stream(pikepdf.unparse_content_stream(keep))
                if "/Font" in page.Resources:
                    del page.Resources["/Font"]
        pdf.save(path)


def art_png(path, w_mm, h_mm, draw, dpi=600):
    """Render a small piece of artwork (logo, call-out circle, tagline) to a transparent PNG for Word, PowerPoint or
    the web. draw(c) gets a ReportLab canvas in mm with the origin at the lower-left; use rgb() colours."""
    from reportlab.pdfgen import canvas
    stem = os.path.splitext(path)[0]
    c = canvas.Canvas(stem + ".pdf", pagesize=(w_mm * MM, h_mm * MM))
    c.scale(MM, MM)
    draw(c)
    c.save()
    try:
        import pypdfium2
        page = pypdfium2.PdfDocument(stem + ".pdf")[0]
        page.render(scale=dpi / 72, fill_color=(255, 255, 255, 0)).to_pil().save(path, dpi=(dpi, dpi))
    except ImportError:
        subprocess.run(["pdftocairo", "-png", "-transp", "-singlefile", "-r", str(dpi), stem + ".pdf", stem], check=True)
    os.remove(stem + ".pdf")
    return path


def logo_png(path, color="red", width_px=2400, icon=False):
    """Transparent PNG of the logo (or icon): "red" for white grounds, "white" for red grounds."""
    w_mm = width_px / 600 * 25.4
    h_mm = w_mm * (ICON_BOX[3] / ICON_BOX[2] if icon else ASPECT)
    return art_png(path, w_mm, h_mm, lambda c: draw_logo(c, 0, 0, w_mm, rgb(color), icon))


def docx_pages(path, w_mm, h_mm, pages):
    """Write a .docx of designed pages (certificate, notice, flyer). Every item sits at an exact spot, so the Word
    file matches the layout maths while the text stays editable; the fonts used are embedded.
    pages = [[item, ...], ...]; positions are in mm from the TOP-LEFT corner of the page:
      ("text", face, text, x, baseline, size_pt, "#RRGGBB")   one line whose ink starts at x and may grow to the page
                                                               edge when retyped; add "center" or "right" as an 8th
                                                               field to centre the line on x or end it there
      ("image", png_path, x, top, width)                      logo, call-out circle, photo; a 6th field is alt text
      ("rule", x, y, length, thickness_pt, "#RRGGBB")         signature line and the like
    Keep pictures and text from overlapping: which one sits on top differs between Word and LibreOffice."""
    W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    D = "http://schemas.openxmlformats.org/drawingml/2006/"
    tw, emu = (lambda mm: round(mm * 1440 / 25.4)), (lambda mm: round(mm * 36000))
    chunk = lambda tag, data: struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))
    media, used, body, n = {}, {}, [], 0
    for number, items in enumerate(pages):
        drawings, frames = [], []
        for item in items:
            if item[0] == "text":
                face, text, x, base, pt, colour = item[1:7]
                align, tt = (item[7] if len(item) > 7 else "left"), face.tt
                # Word and LibreOffice read different ascent tables; halfway between is within a hair for Rubik, exact for Outfit
                top = base - (tt["hhea"].ascent + tt["OS/2"].usWinAscent) / 2 / face.upm * pt * PT
                if align == "left":
                    fx = x - face.ink(text, pt * PT)[0]
                    fw, jc = w_mm - fx - 3, ""
                elif align == "right":
                    fx, fw, jc = 3, x - 3, '<w:jc w:val="right"/>'
                else:
                    fw = 2 * (min(x, w_mm - x) - 3)
                    fx, jc = x - fw / 2, '<w:jc w:val="center"/>'
                family, style = tt["name"].getDebugName(1), tt["name"].getDebugName(2)
                used[(family, style if style in ("Bold", "Italic") else "Regular")] = face.path
                look = (f'<w:rFonts w:ascii="{family}" w:hAnsi="{family}" w:cs="{family}"/>{"<w:b/>" if style == "Bold" else ""}'
                        f'<w:noProof/><w:color w:val="{colour.lstrip("#")}"/>%s<w:kern w:val="2"/><w:sz w:val="{round(pt * 2)}"/>')
                runs = ""
                for i, piece in enumerate(re.split(r"([VW])(?=[VW])", text) if face.vv else [text]):
                    esc = piece.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
                    air = f'<w:spacing w:val="{round(face.vv * pt * 20)}"/>' if i % 2 else ""  # opens V V (see Face)
                    runs += f'<w:r><w:rPr>{look % air}</w:rPr><w:t xml:space="preserve">{esc}</w:t></w:r>' if piece else ""
                frames.append(f'<w:p><w:pPr><w:framePr w:w="{tw(fw)}" w:hSpace="0" w:vSpace="0" w:wrap="none" w:hAnchor="page" '
                              f'w:vAnchor="page" w:x="{tw(fx)}" w:y="{tw(top)}"/><w:spacing w:before="0" w:after="0"/>{jc}</w:pPr>{runs}</w:p>')
                continue
            if item[0] == "image":
                data = open(item[1], "rb").read()
                px_w, px_h = struct.unpack(">II", data[16:24])
                x, y, cx, cy = item[2], item[3], item[4], item[4] * px_h / px_w
                alt = item[5].replace("&", "&amp;").replace('"', "&quot;").replace("<", "&lt;") if len(item) > 5 else ""
            else:  # a rule is a one-pixel picture stretched to size
                data = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)) +
                        chunk(b"IDAT", zlib.compress(b"\x00" + bytes.fromhex(item[5].lstrip("#")))) + chunk(b"IEND", b""))
                x, y, cx, cy, alt = item[1], item[2], item[3], item[4] * PT, ""
            n += 1
            media[f"image{n}.png"] = data
            drawings.append(
                f'<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="{n}" '
                f'behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/>'
                f'<wp:positionH relativeFrom="page"><wp:posOffset>{emu(x)}</wp:posOffset></wp:positionH>'
                f'<wp:positionV relativeFrom="page"><wp:posOffset>{emu(y)}</wp:posOffset></wp:positionV>'
                f'<wp:extent cx="{emu(cx)}" cy="{emu(cy)}"/><wp:wrapNone/><wp:docPr id="{n}" name="Picture {n}" descr="{alt}"/>'
                f'<a:graphic><a:graphicData uri="{D}picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="{n}" name="Picture {n}"/>'
                f'<pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdImg{n}"/><a:stretch><a:fillRect/>'
                f'</a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{emu(cx)}" cy="{emu(cy)}"/>'
                f'</a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData>'
                f'</a:graphic></wp:anchor></w:drawing></w:r>')
        plain = '<w:p><w:pPr>{}<w:spacing w:before="0" w:after="0"/></w:pPr>{}</w:p>'  # frames hang on the paragraph after them
        body.append((plain.format("<w:pageBreakBefore/>", "") if number else "") + "".join(frames) + plain.format("", "".join(drawings)))
    head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    land = ' w:orient="landscape"' if w_mm > h_mm else ""
    rels = "".join(f'<Relationship Id="rIdImg{i}" Type="{R}/image" Target="media/image{i}.png"/>' for i in range(1, n + 1))
    parts = {
        "[Content_Types].xml": f'{head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>'
        + "".join(f'<Override PartName="/word/{name}.xml" ContentType="application/vnd.openxmlformats-officedocument.'
                  f'wordprocessingml.{kind}+xml"/>' for name, kind in (("document", "document.main"), ("styles", "styles"),
                                                                    ("settings", "settings"), ("fontTable", "fontTable")))
        + "</Types>",
        "_rels/.rels": f'{head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        f'<Relationship Id="rId1" Type="{R}/officeDocument" Target="word/document.xml"/></Relationships>',
        "word/_rels/document.xml.rels": f'{head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/'
        f'relationships"><Relationship Id="rId1" Type="{R}/styles" Target="styles.xml"/><Relationship Id="rId2" '
        f'Type="{R}/settings" Target="settings.xml"/><Relationship Id="rId3" Type="{R}/fontTable" Target="fontTable.xml"/>'
        f'{rels}</Relationships>',
        "word/document.xml": f'{head}<w:document xmlns:w="{W}" xmlns:r="{R}" xmlns:wp="{D}wordprocessingDrawing" '
        f'xmlns:a="{D}main" xmlns:pic="{D}picture"><w:body>{"".join(body)}<w:sectPr><w:pgSz w:w="{tw(w_mm)}" '
        f'w:h="{tw(h_mm)}"{land}/><w:pgMar w:top="567" w:right="567" w:bottom="567" w:left="567" w:header="0" '
        f'w:footer="0" w:gutter="0"/></w:sectPr></w:body></w:document>',
        "word/styles.xml": f'{head}<w:styles xmlns:w="{W}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Rubik" '
        'w:hAnsi="Rubik" w:cs="Rubik"/><w:sz w:val="20"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" '
        'w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>',
        "word/settings.xml": f'{head}<w:settings xmlns:w="{W}"><w:zoom w:percent="100"/><w:compat><w:compatSetting '
        'w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>',
        "word/fontTable.xml": f'{head}<w:fonts xmlns:w="{W}" xmlns:r="{R}"/>',
    }
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        for name, xml in parts.items():
            z.writestr(name, xml)
        for name, data in media.items():
            z.writestr("word/media/" + name, data)
    return embed_fonts(path, path, [(family, style, file) for (family, style), file in used.items()])


def embed_fonts(docx_in, docx_out, faces):
    """Embed fonts in a .docx so it opens in the brand typefaces on machines without them (Word and LibreOffice
    honour this). faces = [("Outfit ExtraBold", "Regular", path), ("Rubik", "Regular", path), ("Rubik", "Bold",
    path)] - the font name exactly as the document's runs use it, then Regular / Bold / Italic / BoldItalic."""
    import uuid
    with zipfile.ZipFile(docx_in) as z:
        parts = {n: z.read(n) for n in z.namelist() if not n.endswith("/")}
    rel_ns = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    rels, embeds = [], {}
    for i, (name, style, path) in enumerate(faces, 1):
        guid = str(uuid.uuid4()).upper()
        key = bytes.fromhex(guid.replace("-", ""))[::-1]
        data = open(path, "rb").read()
        parts[f"word/fonts/brand{i}.odttf"] = bytes(b ^ key[j % 16] for j, b in enumerate(data[:32])) + data[32:]
        rels.append(f'<Relationship Id="rIdBrand{i}" Target="fonts/brand{i}.odttf" Type="{rel_ns}/font"/>')
        embeds.setdefault(name, {})[style] = f'<w:embed{style} r:id="rIdBrand{i}" w:fontKey="{{{guid}}}"/>'
    table = parts["word/fontTable.xml"].decode("utf8")
    table = re.sub(r"<w:fonts\b([^>]*?)/>", r"<w:fonts\1></w:fonts>", table, count=1)
    if "xmlns:r=" not in table:
        table = table.replace("<w:fonts ", f'<w:fonts xmlns:r="{rel_ns}" ', 1)
    for name, styles in embeds.items():
        xml = "".join(styles[s] for s in ("Regular", "Bold", "Italic", "BoldItalic") if s in styles)
        table = re.sub(rf'<w:font w:name="{re.escape(name)}"\s*/>', f'<w:font w:name="{name}"></w:font>', table)
        if f'<w:font w:name="{name}">' in table:
            head, tail = table.split(f'<w:font w:name="{name}">', 1)
            body, rest = tail.split("</w:font>", 1)
            table = f'{head}<w:font w:name="{name}">{body}{xml}</w:font>{rest}'
        else:
            table = table.replace("</w:fonts>", f'<w:font w:name="{name}"><w:charset w:val="00"/><w:family w:val="swiss"/>'
                                                f'<w:pitch w:val="variable"/>{xml}</w:font></w:fonts>')
    parts["word/fontTable.xml"] = table.encode("utf8")
    old = parts.get("word/_rels/fontTable.xml.rels", b"").decode("utf8")
    old = re.sub(r"<Relationships([^>]*?)/>", r"<Relationships\1></Relationships>", old, count=1) or (
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>')
    parts["word/_rels/fontTable.xml.rels"] = old.replace("</Relationships>", "".join(rels) + "</Relationships>").encode("utf8")
    types_xml = parts["[Content_Types].xml"].decode("utf8")
    if 'Extension="odttf"' not in types_xml:
        types_xml = types_xml.replace("<Default ", '<Default Extension="odttf" ContentType="application/vnd.openxmlformats'
                                                   '-officedocument.obfuscatedFont"/><Default ', 1)
    parts["[Content_Types].xml"] = types_xml.encode("utf8")
    settings = parts["word/settings.xml"].decode("utf8")
    if "<w:embedTrueTypeFonts" not in settings:  # schema order: right after the view / print flags
        earlier = ("writeProtection|view|zoom|removePersonalInformation|removeDateAndTime|doNotDisplayPageBoundaries|"
                   "displayBackgroundShape|printPostScriptOverText|printFractionalCharacterWidth|printFormsData")
        ends = [m.end() for m in re.finditer(rf"<w:(?:{earlier})\b[^>]*/>", settings)]
        at = max(ends) if ends else re.search(r"<w:settings\b[^>]*>", settings).end()
        settings = settings[:at] + "<w:embedTrueTypeFonts/>" + settings[at:]
    parts["word/settings.xml"] = settings.encode("utf8")
    first = ["[Content_Types].xml", "_rels/.rels"]
    with zipfile.ZipFile(docx_out, "w", zipfile.ZIP_DEFLATED) as z:
        for n in first + sorted(n for n in parts if n not in first):
            z.writestr(n, parts[n])
    return docx_out


def audit(path):
    """Compliance aid: print every colour and font a .pdf / .docx / .pptx uses and flag those that are not brand
    values. Returns {"off_palette": [...], "fonts": [...]}. It cannot see inside placed images."""
    by_hex = {v[3][1:]: k for k, v in PALETTE.items()}
    by_cmyk = {v[1]: k for k, v in PALETTE.items()}
    by_cmyk.update({v: k + " (paper-print house build)" for k, v in PAPER.items()})
    by_cmyk[(0, 0, 0, 100)] = "black, K only (fine for small text)"
    by_rgb = {v[2]: k for k, v in PALETTE.items()}
    used, named = {}, set()
    if path.lower().endswith(".pdf"):
        import pikepdf
        with pikepdf.open(path) as pdf:
            for page in pdf.pages:
                res = page.get("/Resources") or {}
                for f in (res.get("/Font") or {}).values():
                    named.add(str(f.get("/BaseFont", "?")).lstrip("/"))
                for cs in (res.get("/ColorSpace") or {}).values():
                    if isinstance(cs, pikepdf.Array) and str(cs[0]) == "/Separation":
                        used["spot " + str(cs[1]).lstrip("/")] = "spot colour"
                for args, op in pikepdf.parse_content_stream(page):
                    o = str(op)
                    if o in ("k", "K"):
                        v = tuple(round(float(n) * 100) for n in args)
                        used[f"CMYK {v}"] = by_cmyk.get(v)
                    elif o in ("rg", "RG"):
                        v = tuple(round(float(n) * 255) for n in args)
                        used[f"RGB {v}"] = by_rgb.get(v)
                    elif o in ("g", "G"):
                        v = round(float(args[0]) * 100)
                        used[f"gray {v}%"] = {0: "black", 100: "white"}.get(v)
    else:  # Word / PowerPoint: the visible parts plus only those styles the document really uses
        with zipfile.ZipFile(path) as z:
            names = z.namelist()
            read = lambda n: z.read(n).decode("utf8", "ignore")
            visible = r"(word/(document|header\d*|footer\d*)|ppt/(slides|slideLayouts|slideMasters)/[^/]+)\.xml$"
            body = [read(n) for n in names if re.match(visible, n)]
            if "word/styles.xml" in names:
                ids = set(re.findall(r'<w:(?:pStyle|rStyle|tblStyle) w:val="([^"]+)"', "".join(body)))
                for m in re.finditer(r"<w:docDefaults>.*?</w:docDefaults>|<w:style\b.*?</w:style>", read("word/styles.xml"), re.S):
                    sid = re.search(r'w:styleId="([^"]+)"', m.group(0)[:300])
                    if not sid or 'w:default="1"' in m.group(0)[:300] or sid.group(1) in ids:
                        body.append(m.group(0))
            theme = "".join(read(n) for n in names if re.search(r"(word|ppt)/theme/theme1\.xml$", n))
            if "ppt/theme/theme1.xml" in names:  # slides that set no font inherit these
                named.update(re.findall(r'<a:(?:major|minor)Font>\s*<a:latin typeface="([^"]+)"', theme))
            scheme = dict(re.findall(r'<a:(dk1|lt1|dk2|lt2|accent\d|hlink|folHlink)>.*?(?:srgbClr val|lastClr)="([0-9A-Fa-f]{6})"', theme, re.S))
            alias = {"tx1": "dk1", "bg1": "lt1", "tx2": "dk2", "bg2": "lt2", "text1": "dk1", "background1": "lt1",
                     "text2": "dk2", "background2": "lt2", "hyperlink": "hlink"}
            for xml in body:
                for h in re.findall(r'(?:<w:color [^>]*?w:val|w:fill|w:color|srgbClr val)="([0-9A-Fa-f]{6})"', xml):
                    used["#" + h.upper()] = by_hex.get(h.upper())
                for ref in set(re.findall(r'(?:schemeClr val|w:themeColor)="(\w+)"', xml)):  # colours that arrive through the theme
                    h = scheme.get(alias.get(ref, ref), "").upper()
                    if h:
                        used[f"#{h} (theme {ref})"] = by_hex.get(h)
                named.update(re.findall(r'(?:w:ascii|w:hAnsi|typeface)="([^"+][^"]*)"', xml))
    off = sorted(k for k, v in used.items() if v is None)
    other = sorted(f for f in named if not re.search("outfit|rubik", f, re.I))
    print(f"audit: {os.path.basename(path)}")
    for k in sorted(used):
        print(f"  {'OK ' if used[k] else 'OFF'} {k}" + (f"  = {used[k]}" if used[k] else "  <- not a brand colour"))
    print("  fonts: " + (", ".join(sorted(named)) or "none (all outlines)") + (f"  <- not Outfit/Rubik: {', '.join(other)}" if other else ""))
    return {"off_palette": off, "fonts": other}


def setup(dest="brand_assets"):
    """Write ready-to-place assets (logo and icon as SVG + PNG, in red and in white) and fetch the fonts."""
    os.makedirs(dest, exist_ok=True)
    for icon in (False, True):
        for name in ("red", "white"):
            stem = os.path.join(dest, ("icon-" if icon else "logo-") + name)
            with open(stem + ".svg", "w") as f:
                f.write(logo_svg(HEX[name], icon))
            logo_png(stem + ".png", name, 1200 if icon else 2400, icon)
    return fonts(os.path.join(dest, "fonts"))


if __name__ == "__main__":
    if sys.argv[1:2] == ["setup"]:
        for name, path in setup(*sys.argv[2:3]).items():
            print(name, "->", path)
    elif sys.argv[1:2] == ["audit"]:
        for target in sys.argv[2:]:
            audit(target)
    else:
        print("usage: python3 ooredoo.py setup [folder]  |  python3 ooredoo.py audit file.pdf|.docx|.pptx ...")
