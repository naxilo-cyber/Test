#!/usr/bin/env python3
"""Builds the fillable Handover Sheet PDF (A4): handover-sheet-fillable.pdf in the folder above this one.

The page matches the web app's PDF. The parts that never move (logo, title, Date and Remarks, the table's red
header bar) are drawn on the page. Everything that has to move or hide when items are added is a form field:
each table row is a picture button (its cell borders) with three text fields on top, and each signature block
is a picture button (red bar, labels, lines) with its text fields on top. The "+ Add item" button shows the next
row and moves everything below it down by one row; the round buttons beside the rows remove that row.

Those buttons work in PDF apps that run form scripts and can move fields, such as Adobe Acrobat and Acrobat
Reader. Elsewhere the scripts do not run: the buttons stay hidden and the sheet keeps the rows it was saved with.

Usage: python3 fillable/build_form.py     (needs reportlab, pikepdf, fonttools; uharfbuzz for kerning)"""
import io, json, os, sys

import pikepdf
from pikepdf import Array, Dictionary, Name, String
from reportlab.lib.colors import CMYKColor
from reportlab.pdfgen import canvas

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import ooredoo as oo  # noqa: E402  machine copy of the OoredooBrand kit (official logo artwork, fonts as outlines)

OUT = os.path.join(ROOT, "handover-sheet-fillable.pdf")
FONTS = os.path.join(ROOT, "fonts")
MM, PT = oo.MM, oo.PT

# ---- colours: red is the house paper-print build, type is black ink only
RED, WHITE, BLACK = CMYKColor(0, 1, 1, 0), CMYKColor(0, 0, 0, 0), CMYKColor(0, 0, 0, 1)
INK = "0 0 0 1 k"

# ---- geometry, in mm from the top-left corner (the same numbers as src/layout.js)
W, H = 210.0, 297.0
X0, X1 = 24.0, 186.0
CW = X1 - X0
BODY, CELL, BAR_PT = 11.0, 10.5, 11.0
BAR_H, INSET = 9.0, 3.5
COLS = [X0, X0 + CW * 0.40, X0 + CW * 0.72, X1]
TABLE_TOP = 57.0
ROWS_TOP = TABLE_TOP + BAR_H + 1.6
ROW_H = 2 * 2.7 + 0.7 * CELL * PT + 0.6          # 8.59 mm, one line of 10.5 pt text
MAX_ROWS = 10                                     # what fits on one A4 page above the two blocks
GAP = 11.0                                        # table (or block) to the next red bar
BLOCK_H = BAR_H + 0.5 + 8 + 8 + 17 + 8             # bar top to the Date baseline: 50.5 mm
BOTTOM = H - 20

head = oo.Face(os.path.join(FONTS, "Outfit-ExtraBold.ttf"))
reg = oo.Face(os.path.join(FONTS, "Rubik-Regular.ttf"))
bold = oo.Face(os.path.join(FONTS, "Rubik-Bold.ttf"))


def adv(face, text, pt):
    """Advance width in mm, the way a PDF viewer sets the text (no kerning)."""
    hmtx, cmap = face.tt["hmtx"], face.cmap
    return sum(hmtx[cmap.get(ord(ch), ".notdef")][0] for ch in text) / face.upm * pt * PT


def cap(face, pt):
    return face.cap * pt * PT


# ============================================================ drawing (reportlab, mm, origin top-left via helpers)
class Sheet:
    """A reportlab page whose drawing calls take mm from the top-left corner of a box of width w and height h."""

    def __init__(self, c, w, h):
        self.c, self.w, self.h = c, w, h
        c.setPageSize((w * MM, h * MM))
        c.scale(MM, MM)

    def y(self, top):
        return self.h - top

    def text(self, face, s, x, base, pt, color=BLACK):
        face.draw(self.c, s, x, self.y(base), pt * PT, color)

    def rule(self, x1, x2, yy, lw=0.5):
        c = self.c
        c.setStrokeColor(BLACK)
        c.setLineWidth(lw * PT)
        c.line(x1, self.y(yy), x2, self.y(yy))

    def bar(self, x, top, w, labels):
        c = self.c
        c.setFillColor(RED)
        c.roundRect(x, self.y(top + BAR_H), w, BAR_H, 1.6, stroke=0, fill=1)
        base = top + BAR_H / 2 + cap(bold, BAR_PT) / 2
        for lx, s in labels:
            self.text(bold, s, lx, base, BAR_PT, WHITE)

    def box(self, x, top, w, h, lw=0.5):
        c = self.c
        c.setStrokeColor(BLACK)
        c.setLineWidth(lw * PT)
        c.rect(x, self.y(top + h), w, h, stroke=1, fill=0)

    def done(self):
        self.c.showPage()


# ---- the parts. Each picture is its own page; the builder turns pages 2+ into the pictures of buttons.
PAD = 0.4  # room round a picture so half of a 0.5 pt line on its edge is not cut off

DATE_LX = X0 + adv(reg, "Date: ", BODY)
REM_LX = X0 + adv(reg, "Remarks: ", BODY)
BLOCKS = {
    "Received By": [("Name:", "Name", 8), ("ID No.:", "ID No", 8), ("Signature:", None, 17), ("Date:", "Date", 8)],
    "Handed Over By": [("Name:", "Name", 8), ("Designation:", "Designation", 8), ("Signature:", None, 17), ("Date:", "Date", 8)],
}
TITLES = {"Received By": "Items Received By:", "Handed Over By": "Items Handed Over By:"}


def block_rows(kind):
    """[(label, field suffix or None, baseline from the bar's top, x where the value starts, x where its line ends)]"""
    out, base = [], BAR_H + 0.5
    for label, field, step in BLOCKS[kind]:
        base += step
        lx = X0 + INSET + adv(reg, label + " ", BODY)
        end = lx + 66 if field is None else (lx + 52 if field == "Date" else X1 - INSET)
        out.append((label, field, base, lx, end))
    return out


def draw_page(c):
    s = Sheet(c, W, H)
    oo.draw_logo(c, X0, s.y(13 + 28 * oo.ASPECT), 28, RED)
    s.text(head, "HANDOVER SHEET", X0, 33, 22)
    s.text(reg, "Date:", X0, 43.5, BODY)
    s.rule(DATE_LX + 0.5, DATE_LX + 52, 43.5 + 0.9)
    s.text(reg, "Remarks:", X0, 51, BODY)
    s.rule(REM_LX + 0.5, X1, 51 + 0.9)
    s.bar(X0, TABLE_TOP, CW, [(COLS[i] + 2.5, t) for i, t in enumerate(["Item", "Delivered By", "Received Date"])])
    s.done()


def draw_row(c):
    s = Sheet(c, CW + 2 * PAD, ROW_H + 2 * PAD)
    for i in range(3):
        s.box(COLS[i] - X0 + PAD, PAD, COLS[i + 1] - COLS[i], ROW_H)
    s.done()


def draw_block(c, kind):
    rows = block_rows(kind)
    s = Sheet(c, CW + 2 * PAD, rows[-1][2] + 2 + PAD)
    s.bar(PAD, PAD, CW, [(INSET + PAD, TITLES[kind])])
    for label, field, base, lx, end in rows:
        s.text(reg, label, INSET + PAD, PAD + base, BODY)
        if field is None:
            s.rule(lx + 1 - X0 + PAD, end - X0 + PAD, PAD + base + 1.2)
        else:
            s.rule(lx + 0.5 - X0 + PAD, end - X0 + PAD, PAD + base + 0.9)
    s.done()


ADD_W, ADD_H = 27.0, 6.4
DEL_D = 5.0


def draw_add(c):
    s = Sheet(c, ADD_W, ADD_H)
    c.setFillColor(RED)
    c.roundRect(0, 0, ADD_W, ADD_H, ADD_H / 2, stroke=0, fill=1)
    pt = 9.0
    label = "+ Add item"
    bold.draw(c, label, ADD_W / 2, s.y(ADD_H / 2 + cap(bold, pt) / 2), pt * PT, WHITE, align="center")
    s.done()


def draw_del(c):
    s = Sheet(c, DEL_D, DEL_D)
    c.setFillColor(RED)
    c.circle(DEL_D / 2, DEL_D / 2, DEL_D / 2, stroke=0, fill=1)
    c.setStrokeColor(WHITE)
    c.setLineWidth(0.45)
    c.setLineCap(1)
    k = DEL_D * 0.19
    c.line(DEL_D / 2 - k, DEL_D / 2 - k, DEL_D / 2 + k, DEL_D / 2 + k)
    c.line(DEL_D / 2 - k, DEL_D / 2 + k, DEL_D / 2 + k, DEL_D / 2 - k)
    s.done()


def draw_all():
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pageCompression=1)
    draw_page(c)
    draw_row(c)
    draw_block(c, "Received By")
    draw_block(c, "Handed Over By")
    draw_add(c)
    draw_del(c)
    c.save()
    return buf.getvalue()


# ============================================================ the form (pikepdf)
def font_for_fields(pdf):
    """Rubik Regular as a simple TrueType font (WinAnsi), embedded whole, so typed text uses the brand face."""
    from fontTools.ttLib import TTFont
    path = os.path.join(FONTS, "Rubik-Regular.ttf")
    data = open(path, "rb").read()
    tt = TTFont(path)
    cmap, hmtx, k = tt.getBestCmap(), tt["hmtx"], 1000 / tt["head"].unitsPerEm
    widths = []
    for code in range(32, 256):
        try:
            ch = bytes([code]).decode("cp1252")
        except UnicodeDecodeError:
            widths.append(0)
            continue
        g = cmap.get(ord(ch))
        widths.append(round(hmtx[g][0] * k) if g else 0)
    head_t, os2 = tt["head"], tt["OS/2"]
    ff = pikepdf.Stream(pdf, data)
    ff.Length1 = len(data)
    desc = Dictionary(Type=Name.FontDescriptor, FontName=Name("/Rubik-Regular"), Flags=32,
                      FontBBox=Array([round(v * k) for v in (head_t.xMin, head_t.yMin, head_t.xMax, head_t.yMax)]),
                      ItalicAngle=0, Ascent=round(tt["hhea"].ascent * k), Descent=round(tt["hhea"].descent * k),
                      CapHeight=round(os2.sCapHeight * k), StemV=80, FontFile2=ff)
    return pdf.make_indirect(Dictionary(Type=Name.Font, Subtype=Name.TrueType, BaseFont=Name("/Rubik-Regular"),
                                        FirstChar=32, LastChar=255, Widths=Array(widths),
                                        Encoding=Name.WinAnsiEncoding, FontDescriptor=pdf.make_indirect(desc)))


def pdf_rect(x1, top, x2, bottom):
    """mm from the top-left -> PDF rectangle [llx lly urx ury] in points."""
    return [round(x1 * MM, 3), round((H - bottom) * MM, 3), round(x2 * MM, 3), round((H - top) * MM, 3)]


def js_rect(r):
    """PDF rectangle -> the order Acrobat's field.rect uses: [upper-left x, upper-left y, lower-right x, lower-right y]."""
    return [r[0], r[3], r[2], r[1]]


def pdf_str(s):
    return "(" + s.encode("cp1252").decode("latin-1").replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)") + ")"


F_PRINT, F_HIDDEN = 4, 2
FF_READONLY, FF_PUSH = 1, 1 << 16
FF_NOSPELL = 1 << 22


def build():
    src = pikepdf.open(io.BytesIO(draw_all()))
    for p in src.pages:  # all type is outlines: drop the drawing library's unused default-font stub
        ops = [(a, op) for a, op in pikepdf.parse_content_stream(p) if str(op) not in ("BT", "ET", "Tf", "TL")]
        p.Contents = src.make_stream(pikepdf.unparse_content_stream(ops))
        if "/Font" in p.Resources:
            del p.Resources["/Font"]
    pdf = pikepdf.new()
    pdf.pages.append(src.pages[0])
    page = pdf.pages[0]
    pics = {name: pdf.copy_foreign(src.pages[i].as_form_xobject())
            for i, name in enumerate(["row", "Received By", "Handed Over By", "add", "del"], start=1)}
    rubik = font_for_fields(pdf)
    annots, fields, moves = [], [], {}

    def add(d):
        d = pdf.make_indirect(d)
        d.P = page.obj
        annots.append(d)
        fields.append(d)
        return d

    def picture(name, rect, pic, flags=F_PRINT, action=None, tip=None, move=False):
        """A button that shows a picture. Read-only when it has no action."""
        d = Dictionary(Type=Name.Annot, Subtype=Name.Widget, FT=Name.Btn, T=String(name), Rect=Array(rect),
                       F=flags, Ff=FF_PUSH | (0 if action else FF_READONLY), H=Name.N if not action else Name.P,
                       BS=Dictionary(W=0), AP=Dictionary(N=pic),
                       MK=Dictionary(I=pic, TP=1, IF=Dictionary(SW=Name.A, S=Name.A, FB=True)))
        if action:
            d.A = Dictionary(S=Name.JavaScript, JS=String(action))
        if tip:
            d.TU = String(tip)
        if move:
            moves[name] = js_rect(rect)
        return add(d)

    def text(name, rect, pt, tip, value="", flags=F_PRINT, date=False, upper=False, validate=None, move=False):
        w, h = rect[2] - rect[0], rect[3] - rect[1]
        base = 1.67 * MM if pt == BODY else 2.4 * MM          # where Acrobat puts the baseline of one line
        body = "/Tx BMC\nEMC"
        if value:
            body = f"/Tx BMC\nq BT /Rubik {pt:g} Tf {INK} 2 {base:.2f} Td {pdf_str(value)} Tj ET Q\nEMC"
        ap = pikepdf.Stream(pdf, body.encode("latin-1"))
        ap.Type, ap.Subtype, ap.BBox = Name.XObject, Name.Form, Array([0, 0, w, h])
        ap.Resources = Dictionary(Font=Dictionary(Rubik=rubik))
        d = Dictionary(Type=Name.Annot, Subtype=Name.Widget, FT=Name.Tx, T=String(name), TU=String(tip),
                       Rect=Array(rect), F=flags, Ff=FF_NOSPELL if date else 0, DA=String(f"/Rubik {pt:g} Tf {INK}"),
                       Q=0, MK=Dictionary(), AP=Dictionary(N=ap))
        if value:
            d.V = d.DV = String(value)
        aa = {}
        if date:
            aa["K"] = 'AFDate_KeystrokeEx("d mmmm yyyy");'
            aa["F"] = 'AFDate_FormatEx("d mmmm yyyy");'
        if upper:
            # capitals as typed (Acrobat); the format script also shows and prints them in apps that skip that step
            aa["K"] = "if (!event.willCommit) event.change = event.change.toUpperCase();"
            aa["F"] = "event.value = String(event.value).toUpperCase();"
        if validate:
            aa["V"] = validate
        if aa:
            d.AA = Dictionary({"/" + k: Dictionary(S=Name.JavaScript, JS=String(v)) for k, v in aa.items()})
        if move:
            moves[name] = js_rect(rect)
        return add(d)

    def value_rect(x1, x2, base, pt):
        """A one-line field whose text lands on `base` (mm from the top)."""
        below = 1.67 if pt == BODY else 2.4
        return pdf_rect(x1, base + below - (6.0 if pt == BODY else 7.4), x2, base + below)

    # pictures first, so the fields sit on top of them
    for i in range(1, MAX_ROWS + 1):
        top = ROWS_TOP + (i - 1) * ROW_H
        picture(f"Row {i}", pdf_rect(X0 - PAD, top - PAD, X1 + PAD, top + ROW_H + PAD), pics["row"],
                F_PRINT if i == 1 else F_PRINT | F_HIDDEN)
    first_block = ROWS_TOP + ROW_H + GAP
    block_tops = {"Received By": first_block, "Handed Over By": first_block + BLOCK_H + GAP}
    for kind, top in block_tops.items():
        rows = block_rows(kind)
        picture(f"{kind} Block", pdf_rect(X0 - PAD, top - PAD, X1 + PAD, top + rows[-1][2] + 2 + PAD), pics[kind], move=True)

    # header
    text("Date", value_rect(DATE_LX, DATE_LX + 52, 43.5, BODY), BODY, "Date of the handover", date=True,
         validate="if (event.rc) hsDateChanged(this, event.target.value, event.value);")
    text("Remarks", value_rect(REM_LX, X1, 51, BODY), BODY, "Remarks")

    # table rows
    for i in range(1, MAX_ROWS + 1):
        top = ROWS_TOP + (i - 1) * ROW_H
        flags = F_PRINT if i == 1 else F_PRINT | F_HIDDEN
        base = top + 5.593
        for c, (name, tip) in enumerate([("Item", "Item"), ("Delivered By", "Delivered by"), ("Received Date", "Received date")]):
            r = value_rect(COLS[c] + 1.6, COLS[c + 1] - 1.6, base, CELL)
            text(f"{name} {i}", r, CELL, f"{tip}, item {i}", value="Ooredoo Maldives" if c == 1 else "", flags=flags,
                 date=c == 2)

    # buttons, hidden until the form's script shows them
    add_top = ROWS_TOP + ROW_H + 2.2
    picture("Add Item", pdf_rect(X0, add_top, X0 + ADD_W, add_top + ADD_H), pics["add"], F_HIDDEN,
            action="hsAdd(this);", tip="Add another item", move=True)

    # signature blocks
    for kind, top in block_tops.items():
        for label, field, base, lx, end in block_rows(kind):
            if field:
                tip = f"{TITLES[kind][:-1]}: {label[:-1]}"
                text(f"{kind} {field}", value_rect(lx, end, top + base, BODY), BODY, tip, date=field == "Date",
                     upper=field == "ID No", move=True)

    # last in the tab order: Tab goes from the table to "+ Add item" and on to the blocks
    for i in range(1, MAX_ROWS + 1):
        mid = ROWS_TOP + (i - 0.5) * ROW_H
        picture(f"Remove {i}", pdf_rect(X1 + 2, mid - DEL_D / 2, X1 + 2 + DEL_D, mid + DEL_D / 2), pics["del"], F_HIDDEN,
                action=f"hsRemove(this, {i});", tip=f"Remove item {i}")
    text("Rows", pdf_rect(0, 0, 1, 1), BODY, "Number of item rows", value="1", flags=F_HIDDEN)

    page.Annots = pdf.make_indirect(Array(annots))
    pdf.Root.AcroForm = pdf.make_indirect(Dictionary(Fields=Array(fields), DA=String(f"/Rubik {BODY:g} Tf {INK}"),
                                                     DR=Dictionary(Font=Dictionary(Rubik=rubik))))
    script = open(os.path.join(HERE, "form.js"), encoding="utf8").read()
    config = {"max": MAX_ROWS, "row": round(ROW_H * MM, 3), "by": "Ooredoo Maldives", "move": moves}
    script = script.replace("/*CONFIG*/", json.dumps(config, separators=(",", ":")))
    js = pdf.make_indirect(Dictionary(S=Name.JavaScript, JS=pdf.make_indirect(pikepdf.Stream(pdf, script.encode("latin-1")))))
    pdf.Root.Names = Dictionary(JavaScript=Dictionary(Names=Array([String("HandoverSheet"), js])))
    pdf.Root.AA = Dictionary(WS=Dictionary(S=Name.JavaScript, JS=String("hsSaving(this, true);")),
                             DS=Dictionary(S=Name.JavaScript, JS=String("hsSaving(this, false);")))
    pdf.Root.ViewerPreferences = Dictionary(DisplayDocTitle=True)
    pdf.docinfo["/Title"] = "Handover Sheet"
    pdf.docinfo["/Subject"] = "Fillable handover sheet"
    pdf.save(OUT, compress_streams=True, object_stream_mode=pikepdf.ObjectStreamMode.generate)
    return OUT, len(fields)


if __name__ == "__main__":
    out, n = build()
    print(f"{os.path.relpath(out)}: {os.path.getsize(out) // 1024} KB, {n} fields, up to {MAX_ROWS} items")
    last = ROWS_TOP + MAX_ROWS * ROW_H + 2 * (GAP + BLOCK_H)
    assert last <= BOTTOM + 0.01, f"{MAX_ROWS} rows do not fit: the last line would sit at {last:.1f} mm"
