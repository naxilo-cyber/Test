# Print Colour Match

A browser page for the Ooredoo brand team. Pick the material a job is printed on and it gives the print code
(CMYK build) of every brand colour for that material. Drop print PDFs and it lists every colour they paint with,
proposes which ones are brand colours, and writes new PDFs with the confirmed ones set to those codes.

Files are read and written in the browser tab. Nothing is uploaded.

Published as a private claude.ai Artifact: https://claude.ai/artifact/RrVyRNi9YLJTkjmJ3JHmND (shared from the page's Share menu).

## What it does

- **Print codes.** The brand palette (red, white, black and the five secondary pairs, from the OoredooBrand
  skill) is built into the page with the guideline's CMYK builds. A material can carry its own build for any
  colour; otherwise the guideline build is shown, labelled as such. Seed list: Paper (red C0 M100 Y100 K0, the
  house rule for paper prints) and Fabric (red C4 M100 Y100 K11).
- **Shared material list.** Materials and their own builds live in the Artifact's database (collection
  `materials`, one document per material: `{name, order, overrides: {<colour id>: [c, m, y, k]}}`). Everyone
  signed in reads it; Editors and the owner change it inside the page. Outside claude.ai the page falls back to
  the built-in Paper and Fabric, read-only.
- **Converter.** Vector artwork and live text only. A colour is changed by replacing the operator that sets it
  with plain (device) CMYK, so the numbers a printer reads are exactly the code. Brand Pantone spot inks become
  CMYK and their tints keep their strength. Photos, placed images, gradients, patterns, ink mixes (DeviceN) and
  Type 3 fonts are listed per file and left alone. Cut lines and other technical inks are locked.
- **Safety.** A file that cannot be read cleanly is refused, never half-converted. After converting, the new
  file is read from scratch and what it paints with is compared with the original: only the confirmed colours
  may have moved. Illustrator's private copy of the artwork is removed from converted files, because
  Illustrator would otherwise reopen that copy with the old colours.

Choices worth knowing: black is never pre-ticked (K-only black is right for small text); a guideline build is
not a tested match for a material, and the page never invents a "closest" code by calculation.

## Files

| File | What it is |
|---|---|
| `page.html` | The page as it is published (body only; the viewer wraps it). The logo is the official artwork from the brand kit's `logo_svg()`. |
| `core.js` | The engine: palette, colour matching, PDF reading and rewriting, verification. No DOM; runs in the page and under Node. |
| `app.js` | The screen: materials, swatch chart, review list, conversion, downloads, the "what changes" map. |
| `sample.js` | A small brand poster, shown as "Sample file" until real PDFs are dropped. Generated. |
| `tools/make_fixtures.py` | Builds the test PDFs in `tools/fixtures/` (and `sample.js` when given the brand kit). |
| `tools/test_core.mjs` | Engine tests under Node. |
| `tools/check_output.py` | Independent check of the converted fixtures with pikepdf and PDFium. |
| `tools/e2e_test.mjs` | Drives the real page in headless Chromium, including a stand-in for the viewer's database. |

Libraries, loaded from jsDelivr: pdf-lib 1.17.1 (read/write), pdf.js 3.11.174 (preview, run on the main thread),
fflate 0.8.2 (zip). Fonts: Outfit and Rubik from Google Fonts.

## Testing

```bash
npm install --no-save pdf-lib@1.17.1 pdfjs-dist@3.11.174 fflate@0.8.2 playwright
```

```bash
node tools/test_core.mjs
```

```bash
python3 tools/check_output.py
```

```bash
node tools/e2e_test.mjs
```

`check_output.py` needs `pip install pikepdf pypdfium2 pillow` and reads what `test_core.mjs` wrote to
`tools/out/`. To rebuild the fixtures: `python3 tools/make_fixtures.py --kit <folder with ooredoo.py>`; the
kit is the Python file inside the OoredooBrand skill, extracted by machine. `chromium.pdf`, `cairo.pdf` and
`objstm.pdf` in the fixtures are not generated: they come from a browser print, `pdftocairo` and qpdf.

Every fixture is a stand-in. The app has not yet been run on a real job file from Illustrator or InDesign.

## Publishing

Publish `page.html` with the Artifact tool, `files` for `core.js`, `app.js` and `sample.js`, and

```json
{"downloads": true, "db": {"rules": [{"path": "materials", "read": "view", "write": "admin"}]}, "user": {}}
```

as capabilities. The material list is data, not page source: change it in the page, or with the ArtifactData tool.

## Limits

- Images are never recoloured, including a greyscale image coloured with a spot ink.
- Spot-to-CMYK changes how an object overprints. The page says where overprint is on; check those in Acrobat's
  Output Preview.
- A file that remaps plain CMYK (`DefaultCMYK`) or blends transparency in RGB can still have its numbers
  changed by the printer's system. The page says when a file does this.
- A converted file keeps its PDF version and structure, but PDF/X certification is a claim about the whole
  file: run preflight again if the printer requires it.
- Very large files (over about 150 MB) may exhaust browser memory.
