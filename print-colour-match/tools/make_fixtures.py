#!/usr/bin/env python3
"""Build the test PDFs for Print Colour Match into tools/fixtures/.

    python3 tools/make_fixtures.py [--kit DIR]

--kit DIR is a folder holding the OoredooBrand kit (ooredoo.py, extracted from the skill) and its brand_assets/fonts.
With it, the brand poster and the page's built-in sample (sample.js) are made too; without it they are skipped.
Needs pikepdf and reportlab.
"""
import argparse, base64, os, struct, sys, zlib

import pikepdf
from pikepdf import Array, Dictionary, Name, Pdf, Stream

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "fixtures")

RED_G = "0 0.97 1 0"          # guideline red
RED_P = "0 1 1 0"             # paper build
CRIMSON = "0 0.97 0.75 0"     # Pantone 711
CORAL = "0 0.7 0.58 0"        # Pantone 178
TEAL = "0.6 0 0.35 0"         # Pantone 333


def page(pdf, content, resources=None, size=(240, 240), **extra):
    p = pdf.add_blank_page(page_size=size)
    if isinstance(content, (list, tuple)):
        p.Contents = Array([pdf.make_stream(c if isinstance(c, bytes) else c.encode("latin1")) for c in content])
    else:
        p.Contents = pdf.make_stream(content if isinstance(content, bytes) else content.encode("latin1"))
    if resources is not None:
        p.Resources = resources
    for k, v in extra.items():
        p.obj[Name("/" + k)] = v
    return p


def save(pdf, name, **kw):
    path = os.path.join(OUT, name)
    pdf.save(path, **kw)
    return path


def icc(pdf, n):
    """An ICCBased colour space. The profile bytes are a stand-in: readers fall back to the alternate space."""
    alt = {1: Name.DeviceGray, 3: Name.DeviceRGB, 4: Name.DeviceCMYK}[n]
    return Array([Name.ICCBased, pdf.make_stream(b"stand-in profile", N=n, Alternate=alt)])


def spot(pdf, name, cmyk):
    fn = Dictionary(FunctionType=2, Domain=[0, 1], C0=[0, 0, 0, 0], C1=list(cmyk), N=1)
    return Array([Name.Separation, Name("/" + name), Name.DeviceCMYK, fn])


def helv(pdf):
    return pdf.make_indirect(Dictionary(Type=Name.Font, Subtype=Name.Type1, BaseFont=Name.Helvetica))


def boxes(*rows):
    """rows of (operators that set a colour, x) -> a filled square for each."""
    return "\n".join(f"{ops} {x} 20 40 40 re f" for ops, x in rows) + "\n"


# ---------------------------------------------------------------- fixtures
def device():
    pdf = Pdf.new()
    c = (f"{RED_G} k 20 180 40 40 re f\n{RED_P} k 70 180 40 40 re f\n{CRIMSON} k 120 180 40 40 re f\n{CORAL} k 170 180 40 40 re f\n"
         f"{TEAL} k 20 130 40 40 re f\n0.929 0.11 0.141 rg 70 130 40 40 re f\n1 0.345 0.365 rg 120 130 40 40 re f\n"
         f"0 0 0 1 k 170 130 40 40 re f\n0.4 0.4 0.4 1 k 20 80 40 40 re f\n0 g 70 80 40 40 re f\n1 g 120 80 40 40 re f\n"
         f"{RED_G} K 4 w 170 80 40 40 re S\n0 0 0 0 k 20 30 40 40 re f\n"
         f"0 0.95 1 0 k 70 30 40 40 re f\n0 0.95 0.9 0 k 120 30 40 40 re f\n0.2 0.3 0.4 0.1 k 170 30 40 40 re f\n"
         f"q {RED_G} k 5 5 10 10 re f Q 20 5 10 10 re f\n"
         f"{RED_G} k {RED_G} K 1 w 40 5 10 10 re B\n")
    page(pdf, c, Dictionary())
    save(pdf, "device.pdf")


def icc_matrix():
    pdf = Pdf.new()
    res = Dictionary(ColorSpace=Dictionary(CS0=icc(pdf, 4), CS1=icc(pdf, 3)), Font=Dictionary(F1=helv(pdf)))
    c = (f"/CS0 cs {RED_G} scn 20 180 40 40 re f\n"            # replaced
         "0 0 0 1 scn 70 180 40 40 re f\n"                      # bare scn after a replacement: needs its space back
         f"q {RED_G} scn 120 180 40 40 re f Q\n"                # replaced inside q
         "0.5 0 0 0 scn 170 180 40 40 re f\n"                   # after Q the space is intact
         f"{RED_G} scn 20 130 40 40 re f\n"                     # replaced outside q ...
         "q 0 0 0 1 scn 70 130 40 40 re f Q\n"                  # ... bare scn inside q
         "0 0.5 0 0 scn 120 130 40 40 re f\n"                   # ... and again after Q
         f"/CS0 CS {RED_G} SCN 3 w 170 130 40 40 re S\n"        # stroke
         "0 0 0 1 SCN 20 80 40 40 re S\n"
         f"BT /F1 14 Tf {RED_G} scn 70 90 Td (Red) Tj ET\n"     # inside a text object
         "BT /F1 14 Tf 0 0 0 1 scn 120 90 Td (Black) Tj ET\n"
         f"/CS0 cs {RED_P} scn 170 80 40 40 re f\n"             # right numbers, colour-managed
         "/CS1 cs 0.929 0.11 0.141 scn 20 30 40 40 re f\n"      # managed RGB red
         "0 0 1 scn 70 30 40 40 re f\n")
    page(pdf, c, res)
    save(pdf, "icc_matrix.pdf")


def forms():
    pdf = Pdf.new()
    inner = pdf.make_stream(f"{CORAL} k 0 0 10 10 re f\n".encode(), Type=Name.XObject, Subtype=Name.Form, BBox=[0, 0, 10, 10],
                            Resources=Dictionary())
    shared = pdf.make_stream(f"{RED_G} k 0 0 40 40 re f\nq 1 0 0 1 15 15 cm /In Do Q\n".encode(), Type=Name.XObject, Subtype=Name.Form,
                             BBox=[0, 0, 40, 40], Resources=Dictionary(XObject=Dictionary(In=inner)))
    # no /Resources of its own: uses the page's CS0
    bare = pdf.make_stream(f"/CS0 cs {RED_G} scn 0 0 40 40 re f\n0 0 0 1 scn 10 10 10 10 re f\n".encode(), Type=Name.XObject,
                           Subtype=Name.Form, BBox=[0, 0, 40, 40])
    # paints with whatever colour the page set
    inherit = pdf.make_stream(b"0 0 40 40 re f\n", Type=Name.XObject, Subtype=Name.Form, BBox=[0, 0, 40, 40], Resources=Dictionary())
    res = pdf.make_indirect(Dictionary(ColorSpace=Dictionary(CS0=icc(pdf, 4)),
                                       XObject=Dictionary(Sh=shared, Bare=bare, Inh=inherit)))
    c1 = ("q 1 0 0 1 20 180 cm /Sh Do Q\nq 1 0 0 1 70 180 cm /Bare Do Q\n"
          f"{RED_G} k q 1 0 0 1 120 180 cm /Inh Do Q\n{TEAL} k q 1 0 0 1 170 180 cm /Inh Do Q\n")
    c2 = "q 1 0 0 1 20 20 cm /Sh Do Q\nq 1 0 0 1 70 20 cm /Bare Do Q\n"
    page(pdf, c1, res)
    page(pdf, c2, res)
    save(pdf, "forms.pdf")

    pdf = Pdf.new()   # a form that sets a colour in the space the page selected: must be refused
    f = pdf.make_stream(f"{RED_G} scn 0 0 40 40 re f\n".encode(), Type=Name.XObject, Subtype=Name.Form, BBox=[0, 0, 40, 40],
                        Resources=Dictionary())
    page(pdf, "/CS0 cs 0 0 0 1 scn q 1 0 0 1 20 20 cm /F Do Q\n", Dictionary(ColorSpace=Dictionary(CS0=icc(pdf, 4)), XObject=Dictionary(F=f)))
    save(pdf, "form_inherits_space.pdf")


def spots():
    pdf = Pdf.new()
    lab = Array([Name.Lab, Dictionary(WhitePoint=[0.9642, 1, 0.8249], Range=[-128, 127, -128, 127])])
    lab_fn = Dictionary(FunctionType=2, Domain=[0, 1], C0=[100, 0, 0], C1=[62, 62, 31], N=1, Range=[0, 100, -128, 127, -128, 127])
    ps = pdf.make_stream(b"{dup 0 mul exch dup 0.97 mul exch dup 0.75 mul exch 0 mul}", FunctionType=4, Domain=[0, 1], Range=[0, 1] * 4)
    cs = Dictionary(
        Red=spot(pdf, "PANTONE 2035 C", [0, 0.97, 1, 0]),
        Coral=Array([Name.Separation, Name("/PANTONE 178 C"), lab, lab_fn]),
        Crim=Array([Name.Separation, Name("/PANTONE 711 C"), Name.DeviceCMYK, ps]),
        Cut=spot(pdf, "CutContour", [0, 1, 0, 0]),
        Die=spot(pdf, "Dieline", [0, 1, 1, 0]),
        House=spot(pdf, "Brand Red", [0, 1, 1, 0]),
        Long=spot(pdf, "PANTONE 20355 C", [0, 0.9, 1, 0]),
        All=Array([Name.Separation, Name.All, Name.DeviceCMYK, Dictionary(FunctionType=2, Domain=[0, 1], C0=[0, 0, 0, 0], C1=[1, 1, 1, 1], N=1)]),
    )
    c = ("/Red cs 1 scn 20 180 40 40 re f\n"                    # the usual pair
         "/Red cs 120 180 40 40 re f\n"                         # ink selected again and painted at its initial 100%, no scn
         "0.5 scn 70 180 40 40 re f\n"                          # a tint
         "/Red CS 0.5 SCN 3 w 170 180 40 40 re S\n"             # stroke tint
         "/Coral cs 1 scn 20 130 40 40 re f\n"                  # Lab alternate
         "/Crim cs 1 scn 70 130 40 40 re f\n"                   # PostScript tint transform
         "/House cs 1 scn 120 130 40 40 re f\n"                 # a red spot that is not a brand Pantone
         "/Long cs 1 scn 170 130 40 40 re f\n"                  # 20355 is not 2035
         "/Cut CS 1 SCN 0.25 w 10 10 220 220 re S\n"            # cut path: never touch
         "/Die CS 1 SCN 0.25 w 14 14 212 212 re S\n"
         "/All cs 1 scn 20 80 5 5 re f\n")
    page(pdf, c, Dictionary(ColorSpace=cs))
    save(pdf, "spots.pdf")

    pdf = Pdf.new()   # one spot, one tint left alone by the test: the ink must stay in the file
    c = "/Red cs 1 scn 20 180 40 40 re f\n0.3 scn 70 180 40 40 re f\n1 scn 120 180 40 40 re f\n"
    page(pdf, c, Dictionary(ColorSpace=Dictionary(Red=spot(pdf, "PANTONE 2035 C", [0, 0.97, 1, 0]))))
    save(pdf, "spot_partial.pdf")


def structure():
    pdf = Pdf.new()
    shared = pdf.make_stream(f"{RED_G} k 20 180 40 40 re f\n".encode())
    p1 = pdf.add_blank_page(page_size=(240, 240))
    p2 = pdf.add_blank_page(page_size=(240, 240))
    p3 = pdf.add_blank_page(page_size=(240, 240))
    p1.Contents = shared
    p2.Contents = shared                                           # one stream, two pages
    p3.Contents = Array([pdf.make_stream(f"/CS0 cs {RED_G}".encode()), pdf.make_stream(b"scn 20 20 40 40 re"),
                         pdf.make_stream(b"f 0 0 0 1 scn 70 20 40 40 re f\n")])   # operands and operator in different streams
    for p in (p1, p2, p3):
        if "/Resources" in p.obj:
            del p.obj["/Resources"]
    pdf.Root.Pages.Resources = Dictionary(ColorSpace=Dictionary(CS0=icc(pdf, 4)))   # inherited from the page tree
    save(pdf, "structure.pdf")


def canva_like():
    pdf = Pdf.new()
    mask = pdf.make_stream(bytes([0b10101010, 0b01010101] * 4), Type=Name.XObject, Subtype=Name.Image, Width=8, Height=8,
                           ImageMask=True, BitsPerComponent=1)
    res = Dictionary(ColorSpace=Dictionary(sRGB=icc(pdf, 3)), XObject=Dictionary(M=mask), Font=Dictionary(F1=helv(pdf)))
    c = ("0.929 0.110 0.141 rg 20 180 40 40 re f\n"             # brand red, RGB
         "1 0.820 0 rg 70 180 40 40 re f\n"                     # Pantone 109
         "0 0.278 0.733 rg 120 180 40 40 re f\n"                # Pantone 2728
         "/sRGB cs 0.941 0.306 0.596 scn 170 180 40 40 re f\n"  # Pantone 212, tagged sRGB
         "1 0 0 rg 20 130 40 40 re f\n"                         # pure RGB red: close, not the brand red
         "0 0 0 rg BT /F1 12 Tf 70 140 Td (RGB black text) Tj ET\n"
         "0.929 0.110 0.141 rg q 40 0 0 40 170 130 cm /M Do Q\n"   # stencil mask painted in red
         "0.929 0.110 0.141 RG 2 w 20 80 40 40 re S\n"
         "0.5 0.5 0.5 rg 70 80 40 40 re f\n")
    page(pdf, c, res, Group=Dictionary(Type=Name.Group, S=Name.Transparency, CS=Name.DeviceRGB))
    save(pdf, "canva_like.pdf")


def overprint():
    pdf = Pdf.new()
    res = Dictionary(ColorSpace=Dictionary(Red=spot(pdf, "PANTONE 2035 C", [0, 0.97, 1, 0]), DefaultCMYK=icc(pdf, 4)),
                     ExtGState=Dictionary(OP=Dictionary(Type=Name.ExtGState, OP=True, op=True, OPM=1),
                                          Off=Dictionary(Type=Name.ExtGState, OP=False, op=False)))
    c = (f"{TEAL} k 0 0 240 240 re f\n/OP gs /Red cs 1 scn 20 180 40 40 re f\n/Off gs {RED_G} k 70 180 40 40 re f\n")
    page(pdf, c, res)
    save(pdf, "overprint.pdf")


def unconvertibles():
    pdf = Pdf.new()
    img = pdf.make_stream(bytes([237, 28, 36] * 16), Type=Name.XObject, Subtype=Name.Image, Width=4, Height=4,
                          ColorSpace=Name.DeviceRGB, BitsPerComponent=8)
    spot_img = pdf.make_stream(bytes(range(0, 256, 16)), Type=Name.XObject, Subtype=Name.Image, Width=4, Height=4,
                               ColorSpace=spot(pdf, "PANTONE 2035 C", [0, 0.97, 1, 0]), BitsPerComponent=8)
    shade = Dictionary(ShadingType=2, ColorSpace=Name.DeviceCMYK, Coords=[0, 0, 40, 0],
                       Function=Dictionary(FunctionType=2, Domain=[0, 1], C0=[0, 0.97, 1, 0], C1=[0, 0, 0, 0], N=1))
    tile = pdf.make_stream(f"{RED_G} k 0 0 4 4 re f\n".encode(), Type=Name.Pattern, PatternType=1, PaintType=1, TilingType=1,
                           BBox=[0, 0, 8, 8], XStep=8, YStep=8, Resources=Dictionary())
    devn = Array([Name.DeviceN, Array([Name.Magenta, Name.Yellow]), Name.DeviceCMYK,
                  pdf.make_stream(b"{0 3 1 roll 0}", FunctionType=4, Domain=[0, 1, 0, 1], Range=[0, 1] * 4)])
    annot = pdf.make_indirect(Dictionary(Type=Name.Annot, Subtype=Name.Square, Rect=[200, 200, 220, 220],
                                         AP=Dictionary(N=pdf.make_stream(f"{RED_G} k 0 0 20 20 re f".encode(), Type=Name.XObject,
                                                                         Subtype=Name.Form, BBox=[0, 0, 20, 20]))))
    res = Dictionary(XObject=Dictionary(Im=img, SIm=spot_img), Shading=Dictionary(Sh=shade),
                     Pattern=Dictionary(P1=tile, P2=Dictionary(PatternType=2, Shading=shade)), ColorSpace=Dictionary(DN=devn))
    inline = b"q 20 0 0 20 20 80 cm BI /W 4 /H 4 /CS /RGB /BPC 8 ID " + bytes([237, 28, 36, 32, 69, 73, 32, 200, 1, 2, 255, 0] * 4) + b" EI Q\n"
    c = (b"q 40 0 0 40 20 180 cm /Im Do Q\nq 40 0 0 40 70 180 cm /SIm Do Q\n"
         b"q 1 0 0 1 120 180 cm /Sh sh Q\n"
         b"/Pattern cs /P1 scn 170 180 40 40 re f\n/P2 scn 20 130 40 40 re f\n"
         b"/DN cs 0.97 1 scn 70 130 40 40 re f\n"
         + inline + f"{RED_G} k 120 130 40 40 re f\n".encode())
    page(pdf, c, res, Annots=Array([annot]))
    save(pdf, "unconvertibles.pdf")


def ai_like():
    """PDF 1.3, plain cross-reference table, indirect /Length, Illustrator private data, a thumbnail. Written by hand
    because qpdf would normalise all of that away."""
    content = f"{RED_G} k 20 20 100 100 re f\n0 0 0 1 k 140 20 40 40 re f\n".encode()
    private = b"%AI12_CompressedData" + b"x" * 400
    objs = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /TrimBox [10 10 190 190] /Contents 4 0 R /Resources << >> "
        b"/PieceInfo << /Illustrator << /LastModified (D:20260101000000Z) /Private 6 0 R >> >> /LastModified (D:20260101000000Z) /Thumb 8 0 R >>",
        b"<< /Length 5 0 R >>\nstream\n" + content + b"\nendstream",
        str(len(content)).encode(),
        b"<< /AIPrivateData1 7 0 R /NumBlock 1 >>",
        b"<< /Length " + str(len(private)).encode() + b" >>\nstream\n" + private + b"\nendstream",
        b"<< /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length 12 >>\nstream\n" + bytes([237, 28, 36] * 4) + b"\nendstream",
    ]
    out = bytearray(b"%PDF-1.3\n%\xe2\xe3\xcf\xd3\n")
    offsets = []
    for i, o in enumerate(objs, 1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n".encode() + o + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n".encode() + b"0000000000 65535 f \n"
    for off in offsets:
        out += f"{off:010d} 00000 n \n".encode()
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    open(os.path.join(OUT, "ai_like.pdf"), "wb").write(out)


def broken():
    pdf = Pdf.new()
    page(pdf, f"{RED_G} k 20 20 40 40 re f\n", Dictionary())
    save(pdf, "encrypted.pdf", encryption=pikepdf.Encryption(owner="o", user="u"))
    data = open(os.path.join(OUT, "device.pdf"), "rb").read()
    open(os.path.join(OUT, "truncated.pdf"), "wb").write(data[:120])
    pdf = Pdf.new()
    page(pdf, f"Q {RED_G} k 20 20 40 40 re f Q Q\n0 0 0 1 k 70 20 40 40 re f\n", Dictionary())     # more Q than q
    save(pdf, "unbalanced_q.pdf")
    pdf = Pdf.new()
    page(pdf, f"{RED_G} k 20 20 40 40 re f\n1 2 3 xyzzy\n", Dictionary())                            # not a PDF operator
    save(pdf, "unknown_operator.pdf")


def poster(kit, name, w=210, h=297, bleed=3):
    """A brand poster made with the kit: outlined type, red in the guideline build, secondary colours as CMYK, RGB and a spot."""
    sys.path.insert(0, kit)
    import ooredoo as oo
    from reportlab.lib.colors import CMYKColorSep, Color
    F = oo.fonts(os.path.join(kit, "brand_assets", "fonts"))
    head, bold, reg = oo.Face(F["Outfit-ExtraBold"]), oo.Face(F["Rubik-Bold"]), oo.Face(F["Rubik-Regular"])
    black, white = oo.cmyk("black"), oo.cmyk("white")
    red = oo.cmyk("red", paper=False)                           # guideline build C0 M97 Y100 K0
    path = os.path.join(OUT, name)
    c = oo.print_canvas(path, w, h, bleed)
    c.setFillColor(white)
    c.rect(-bleed, -bleed, w + 2 * bleed, h + 2 * bleed, stroke=0, fill=1)
    L = oo.place_logo(w, h, min_w=14)
    m = L.m
    lines = ["FASTER", "HOME", "INTERNET"]
    size = min(oo.fit_headline(head, lines, m, w - m), 80 * oo.PT)
    st = oo.headline_stack(head, lines, size, m, h - m)
    for text, y in zip(lines, st.baselines):
        head.draw(c, text, m, y, size, black)
    if st.circle:
        oo.callout(c, *st.circle, [(reg, "From", 1), (bold, [("MVR", 0.6), ("499", 1)], 2), (reg, "per month", 1)], red, white)
    sub = 20 * oo.PT
    for i, text in enumerate(bold.wrap("Fibre broadband for the whole family", sub, w - 2 * m)):
        bold.draw(c, text, m, st.bottom - 2.2 * sub - i * bold.pitch(sub, "sub"), sub, black)
    # supporting blocks in secondary colours, each built a different way (as real files mix them)
    s, y0 = 22, m + 60
    c.setFillColor(oo.cmyk("coral")); c.rect(m, y0, s, s, stroke=0, fill=1)                       # CMYK, guideline build
    c.setFillColor(Color(240 / 255, 78 / 255, 152 / 255)); c.rect(m + s, y0, s, s, stroke=0, fill=1)   # RGB (Pantone 212)
    c.setFillColor(CMYKColorSep(0.9, 0.68, 0, 0, spotName="PANTONE 2728 C")); c.rect(m + 2 * s, y0, s, s, stroke=0, fill=1)   # spot ink
    oo.draw_logo(c, L.x, L.y, L.w, red)
    c.save()
    oo.tidy_pdf(path)
    return path


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--kit")
    a = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)
    device(); icc_matrix(); forms(); spots(); structure(); canva_like(); overprint(); unconvertibles(); ai_like(); broken()
    if a.kit:
        p = poster(a.kit, "poster.pdf")
        data = open(p, "rb").read()
        with open(os.path.join(HERE, "..", "sample.js"), "w") as f:
            f.write("/* Built-in sample poster (tools/make_fixtures.py). Shown as 'Sample file' until real PDFs are dropped. */\n"
                    "(function (g) { g.PCM_SAMPLE = { name: 'Sample poster.pdf', b64: '" + base64.b64encode(data).decode() + "' }; })(globalThis);\n")
        print("poster", len(data), "bytes")
    else:
        print("no --kit: poster.pdf and sample.js not rebuilt")
    for n in sorted(os.listdir(OUT)):
        print(f"{os.path.getsize(os.path.join(OUT, n)):8d}  {n}")


if __name__ == "__main__":
    main()
