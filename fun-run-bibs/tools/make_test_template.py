#!/usr/bin/env python3
"""Build a STAND-IN bib design for testing.

It is not the real artwork. It only has the structure the skill's script relies on:
one 552.756 x 297.638 pt page, a red panel filled with 0.925 0.118 0.153 rg, live text
'5245' (Outfit ExtraBold) followed by the heart clip group with a Thai flag, and live
text '9700' (Rubik Medium), plus the things an Illustrator PDF carries that the build
must drop or keep (PieceInfo, XMP metadata, an image, layers, a second content stream).

  python3 tools/make_test_template.py --work WORKDIR --out template.pdf [--split]
"""
import argparse, io, os, sys, zlib
import pikepdf
from fontTools import subset
from fontTools.ttLib import TTFont

HEART = """484.892 165 m
478 170.5 465.983 178.5 465.983 187.2 c
465.983 193 470.2 197.4 475.6 197.4 c
479.6 197.4 483 195 484.892 191.6 c
486.784 195 490.184 197.4 494.184 197.4 c
499.584 197.4 503.801 193 503.801 187.2 c
503.801 178.5 491.784 170.5 484.892 165 c
h"""


def font_dict(pdf, path, chars, base, symbolic=False):
    opts = subset.Options()
    opts.glyph_names = True
    opts.notdef_outline = True
    opts.layout_features = []
    tt = TTFont(path)
    sub = subset.Subsetter(opts)
    sub.populate(text=chars)
    sub.subset(tt)
    if symbolic:      # the way design apps often embed a subset: Mac Roman + a symbol table at U+F000
        from fontTools.ttLib.tables._c_m_a_p import CmapSubtable
        best = tt.getBestCmap()
        mac, sym = CmapSubtable.newSubtable(0), CmapSubtable.newSubtable(4)
        mac.platformID, mac.platEncID, mac.language, mac.cmap = 1, 0, 0, {c: g for c, g in best.items() if c < 256}
        sym.platformID, sym.platEncID, sym.language, sym.cmap = 3, 0, 0, {0xF000 + c: g for c, g in best.items() if c < 256}
        tt['cmap'].tables = [mac, sym]
    buf = io.BytesIO()
    tt.save(buf)
    data = buf.getvalue()
    full = TTFont(path)
    cmap, hmtx = full.getBestCmap(), full['hmtx']
    first, last = min(map(ord, chars)), max(map(ord, chars))
    widths = [hmtx[cmap[c]][0] if chr(c) in chars else 0 for c in range(first, last + 1)]
    head, os2 = full['head'], full['OS/2']
    ff = pdf.make_stream(data)
    ff['/Length1'] = len(data)
    desc = pdf.make_indirect(pikepdf.Dictionary(
        Type=pikepdf.Name.FontDescriptor, FontName=pikepdf.Name('/' + base), Flags=4 if symbolic else 32,
        FontBBox=[head.xMin, head.yMin, head.xMax, head.yMax], ItalicAngle=0,
        Ascent=os2.sTypoAscender, Descent=os2.sTypoDescender, CapHeight=getattr(os2, 'sCapHeight', 700),
        StemV=120, FontFile2=ff))
    d = pikepdf.Dictionary(
        Type=pikepdf.Name.Font, Subtype=pikepdf.Name.TrueType, BaseFont=pikepdf.Name('/' + base),
        FirstChar=first, LastChar=last, Widths=widths, FontDescriptor=desc)
    if not symbolic:
        d.Encoding = pikepdf.Name.WinAnsiEncoding
    return pdf.make_indirect(d)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--work', required=True, help='folder with fonts/Outfit-ExtraBold.ttf and fonts/Rubik-Medium-500.ttf')
    ap.add_argument('--out', required=True)
    ap.add_argument('--split', action='store_true', help='spread the page over two content streams')
    ap.add_argument('--symbolic', action='store_true', help='embed the fonts as symbolic subsets (Mac Roman + U+F000 cmap)')
    ap.add_argument('--wrong-font', action='store_true', help='embed Rubik Bold under the Rubik Medium name (a font mismatch)')
    a = ap.parse_args()
    pdf = pikepdf.new()
    W, H = 552.756, 297.638
    rubik = os.path.join(a.work, 'fonts', 'Rubik-Medium-500.ttf')
    if a.wrong_font:
        from fontTools.varLib.instancer import instantiateVariableFont
        rubik = a.out + '.rubik-bold.ttf'
        instantiateVariableFont(TTFont(os.path.join(a.work, 'fonts', 'Rubik[wght].ttf')), {'wght': 700}).save(rubik)
    part1 = f"""/OC /MC0 BDC
q
0 0 {W} {H} re
W n
1 1 1 rg
0 0 {W} {H} re
f
0.925 0.118 0.153 rg
/GS0 gs
18 96 m
534.756 96 l
534.756 268 l
522 280 l
30 280 l
18 268 l
h
f
Q
q
0.2 0.2 0.2 RG
0.75 w
[3 2] 0 d
18 88 m 534.756 88 l S
Q
% bottom strip: sponsor boxes and the two small printed flags
0.004 0.004 0.004 rg
40 30 36 8 re f
1 1 1 rg
40 22 36 8 re f
0.063 0.588 0.282 rg
40 14 36 8 re f
0.918 0.192 0.227 rg
40 14 m 52 26 l 40 38 l h f
0.8275 0.1216 0.2118 rg
90 14 36 24 re f
0.0039 0.498 0.251 rg
96 19 24 14 re f
q
60 0 0 20 460 16 cm
/Im0 Do
Q
BT
1 1 1 rg
/GS0 gs
/T1_0 1 Tf
104.4007 0 0 104.4007 167.9771 146.1455 Tm
[(52)-12(45)]TJ
ET
q
{HEART}
W n
0.647 0.098 0.192 rg
454.3 164.0035 61.0926 34.2473 re
f
0.957 0.961 0.973 rg
454.3 169.7114 61.0926 22.8315 re
f
0.176 0.165 0.29 rg
454.3 175.4193 61.0926 11.4158 re
f
Q
"""
    part2 = f"""q
1 1 1 RG
1.2 w
{HEART}
S
Q
BT
1 1 1 rg
/GS0 gs
/T1_1 1 Tf
15.7404 0 0 15.7404 466.5 246.498 Tm
(9700)Tj
ET
0.15 0.15 0.15 rg
30 58 120 6 re f
EMC
"""
    img = pdf.make_stream(zlib.compress(bytes([200, 30, 40] * 12 + [250, 250, 250] * 12)),
                          Type=pikepdf.Name.XObject, Subtype=pikepdf.Name.Image, Width=6, Height=4,
                          ColorSpace=pikepdf.Name.DeviceRGB, BitsPerComponent=8, Filter=pikepdf.Name.FlateDecode)
    ocg = pdf.make_indirect(pikepdf.Dictionary(Type=pikepdf.Name.OCG, Name='Layer 1'))
    res = pikepdf.Dictionary(
        ExtGState=pikepdf.Dictionary(GS0=pdf.make_indirect(pikepdf.Dictionary(
            Type=pikepdf.Name.ExtGState, AIS=False, BM=pikepdf.Name.Normal, CA=1, ca=1, OP=False, op=False, OPM=1, SA=True, SMask=pikepdf.Name.None_))),
        Font=pikepdf.Dictionary(
            T1_0=font_dict(pdf, os.path.join(a.work, 'fonts', 'Outfit-ExtraBold.ttf'), '245', 'ABCDEF+Outfit-ExtraBold', a.symbolic),
            T1_1=font_dict(pdf, rubik, '079', 'GHIJKL+Rubik-Medium', a.symbolic)),
        XObject=pikepdf.Dictionary(Im0=img),
        Properties=pikepdf.Dictionary(MC0=ocg),
        ProcSet=[pikepdf.Name.PDF, pikepdf.Name.Text, pikepdf.Name.ImageC])
    private = pdf.make_stream(os.urandom(300_000))            # stands in for Illustrator's private data
    contents = ([pdf.make_stream(part1.encode()), pdf.make_stream(part2.encode())] if a.split
                else pdf.make_stream((part1 + part2).encode()))
    page = pikepdf.Dictionary(
        Type=pikepdf.Name.Page, MediaBox=[0, 0, W, H], TrimBox=[0, 0, W, H], BleedBox=[0, 0, W, H],
        ArtBox=[18, 14, 534.756, 280], Resources=res, Contents=contents,
        LastModified=pikepdf.String('D:20261101120000+05\'00\''),
        Group=pikepdf.Dictionary(Type=pikepdf.Name.Group, S=pikepdf.Name('/Knockout')),   # not a transparency group
        PieceInfo=pikepdf.Dictionary(Illustrator=pikepdf.Dictionary(
            LastModified=pikepdf.String('D:20261101120000+05\'00\''), Private=pikepdf.Dictionary(AIPrivateData1=private))))
    pdf.pages.append(pikepdf.Page(pdf.make_indirect(page)))
    pdf.Root.OCProperties = pikepdf.Dictionary(OCGs=[ocg], D=pikepdf.Dictionary(Order=[ocg], ON=[ocg]))
    pdf.Root.Metadata = pdf.make_stream(b'<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:format>application/pdf</dc:format></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>',
                                        Type=pikepdf.Name.Metadata, Subtype=pikepdf.Name.XML)
    pdf.docinfo['/Title'] = 'STAND-IN bib design for tests (not the real artwork)'
    pdf.docinfo['/Creator'] = 'make_test_template.py'
    pdf.save(a.out, object_stream_mode=pikepdf.ObjectStreamMode.generate)
    if a.wrong_font:
        os.remove(rubik)
    print(a.out, os.path.getsize(a.out), 'bytes', '(two content streams)' if a.split else '')


if __name__ == '__main__':
    main()
