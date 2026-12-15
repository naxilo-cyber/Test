#!/usr/bin/env python3
"""Bundle the Handover Sheet app into one self-contained HTML file (fonts, logo, PDF library and code inline),
so it opens from a download, an email attachment or a shared drive with no internet connection.

    python3 build.py            -> handover-sheet.html
"""
import base64, json, pathlib

HERE = pathlib.Path(__file__).resolve().parent
FONTS = ["Rubik-Regular", "Rubik-Bold", "Outfit-ExtraBold"]


def script(code, label):
    code = code.replace("</script", "<\\/script")  # never end the inline block early
    return f"<script>/* {label} */\n{code}\n</script>"


def main():
    page = (HERE / "src/index.html").read_text(encoding="utf8")
    fonts = {name: base64.b64encode((HERE / "fonts" / f"{name}.ttf").read_bytes()).decode("ascii") for name in FONTS}
    fillable = base64.b64encode((HERE / "handover-sheet-fillable.pdf").read_bytes()).decode("ascii")  # run fillable/build_form.py first
    parts = [
        script((HERE / "vendor/jspdf.umd.min.js").read_text(encoding="utf8"), "jsPDF (MIT licence, see vendor/jspdf.LICENSE)"),
        script("window.HS_FONTS = " + json.dumps(fonts) + ";", "Outfit and Rubik, SIL Open Font Licence, Latin subset"),
        script("window.HS_FILLABLE = " + json.dumps(fillable) + ";", "fillable PDF form, built by fillable/build_form.py"),
        script((HERE / "src/logo.js").read_text(encoding="utf8"), "logo"),
        script((HERE / "src/layout.js").read_text(encoding="utf8"), "layout"),
        script((HERE / "src/app.js").read_text(encoding="utf8"), "app"),
    ]
    assert page.count("<!--@SCRIPTS@-->") == 1
    out = HERE / "handover-sheet.html"
    out.write_text(page.replace("<!--@SCRIPTS@-->", "\n".join(parts)), encoding="utf8")
    print(f"{out.name}: {out.stat().st_size / 1024:.0f} KB")


if __name__ == "__main__":
    main()
