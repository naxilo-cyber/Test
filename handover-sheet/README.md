# Handover Sheet

A fillable version of the Ooredoo Maldives handover sheet, built as a small web app. Fill it in on a phone or a
computer, sign on screen (or leave the signature lines blank for pen), and get a print-ready PDF.

**The app is one file: [`handover-sheet.html`](handover-sheet.html).** Download it and open it in any modern browser
(Chrome, Edge, Safari, Firefox). It needs no internet connection and no install, because the fonts, logo and PDF engine
are all inside it.

## What it does

- **Live preview** of the sheet as it will print, next to the form on a computer, behind a Preview button on a phone.
- **Sheet details:** date (written out as "24th November 2026") and remarks.
- **Items table:** any number of items, each with "Delivered by" (defaults to Ooredoo Maldives) and a received date.
  Long lists continue on a second page with the table header repeated and the pages numbered.
- **Items received by:** name, ID No. (kept in capitals), and an "on behalf of" option that prints
  "Name: …, on behalf of …" and "ID No.: … on behalf of …", as on the original sheet.
- **Items handed over by:** name and designation, with an option to start every new sheet with your own details.
- **Signatures** drawn with a finger, stylus or mouse, or left blank to sign the printout.
- **Dates move together:** change the sheet date and the item and signature dates that matched it follow.
- **Download PDF, Print, Share** (Share appears on phones that can share files, e.g. to WhatsApp or email).
  Before exporting, the app lists any empty details; those print as blank lines to fill in by hand.
- **Blank form:** More (⋯) → "Download a blank form (PDF)" gives an empty sheet for pen and paper.
- **Saved sheets:** every sheet is saved automatically in the browser. Open, search, duplicate (for next week's
  handover: the receiver's details and both signatures are cleared) or delete them under "Saved".
- **Backup:** More (⋯) → back up to a `.json` file and restore it on another device or browser.
- A4 by default, US Letter available (the original sheet was Letter-sized).

## Where the data lives

Sheets, including signatures and ID numbers, are stored only in the browser that filled them in (`localStorage`).
Nothing is sent anywhere. Clearing the browser's site data deletes them, so back up anything worth keeping. Some
locked-down browsers block storage: the app then says so under the title, and the PDF should be downloaded before
the tab is closed.

## Brand

Built to the Ooredoo brand guideline, through the OoredooBrand kit:

- Official logo artwork (vector, copied by machine from the kit), Outfit ExtraBold for the uppercase title, Rubik for
  everything else, brand red with white type on the section bars, black type on white.
- The PDF is CMYK: red is built C0 M100 Y100 K0 (the house rule for paper prints), text is 100% K.
- The sheet keeps the layout of the existing form, including the logo at the top left. The guideline puts the logo
  bottom right on communication layouts (posters, adverts); this sheet is treated as an office form, like a letterhead.

## Files

| Path | What it is |
|---|---|
| `handover-sheet.html` | The built app: the only file people need |
| `src/index.html` | Page structure and styles |
| `src/app.js` | Form, saving, signature pad, PDF / print / share |
| `src/layout.js` | The sheet layout, shared by the on-screen preview (SVG) and the PDF (jsPDF) |
| `src/logo.js` | Official logo path data. Do not edit |
| `fonts/` | Rubik Regular and Bold, Outfit ExtraBold: Latin subsets, SIL Open Font Licence |
| `vendor/` | jsPDF 4.2.1 (MIT) |
| `build.py` | Bundles everything into `handover-sheet.html` |
| `test/e2e.js` | Browser test: fills, signs, exports, reloads, duplicates, paginates |

## Changing it

Edit the files in `src/`, then rebuild and test:

```bash
python3 build.py
```

```bash
node test/e2e.js /tmp/handover-test
```

The test needs Node with Playwright and Chromium. It writes the PDFs and screenshots it makes into the folder given.
