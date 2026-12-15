# Handover Sheet

A fillable version of the Ooredoo Maldives handover sheet, built as a small web app. Fill it in on a phone or a
computer, sign on screen (or leave the signature lines blank for pen), and get a print-ready PDF.

There are two ways to use it:

- **From its claude.ai link** (a private artifact: [Handover Sheet](https://claude.ai/artifact/PuLyyXQ7qNf1bxabxVpu2Z)).
  Open it from any device while signed in to claude.ai. The owner shares it from the page's Share menu.
- **As one file: [`handover-sheet.html`](handover-sheet.html).** Download it and open it in any modern browser
  (Chrome, Edge, Safari, Firefox). It needs no internet connection and no install, because the fonts, logo and PDF
  engine are all inside it.

## Fillable PDF

[`handover-sheet-fillable.pdf`](handover-sheet-fillable.pdf) is the same sheet as a fillable A4 PDF form, for people
who prefer a PDF app to the web app. The app's More (⋯) menu offers it too; `build.py` puts a copy inside the app, so
run `fillable/build_form.py` before `build.py` after changing the form.

- Type in the Date, Remarks, each item, and both blocks. Dates have a date picker in Adobe Acrobat and Reader, and the
  sheet date fills the other dates that are still empty. ID No. is set in capitals.
- **+ Add item** adds a row to the table and moves the two blocks below it down. The round button beside a row removes
  that row and moves the rows below it up. The sheet holds up to 10 items on one page.
- These buttons need a PDF app that runs form scripts and can move fields: Adobe Acrobat or Acrobat Reader, and
  Chrome's or Edge's built-in PDF viewer. In other apps (Apple Preview, phone PDF viewers, Firefox) the buttons stay
  hidden and the form keeps the rows it was saved with; everything else can still be filled in. In Acrobat on Windows,
  a file opened from email or the web may start in Protected View, which turns scripts off until you choose
  "Enable All Features".
- The buttons never print, and a copy saved in Acrobat stores no buttons, so it looks clean in any app.
- Signatures: sign the printout, or use Acrobat's "Fill & Sign".

## What it does

- **Live preview** of the sheet as it will print, next to the form on a computer, behind a Preview button on a phone.
- **Sheet details:** date (written out as "24th November 2026") and remarks.
- **Items table:** any number of items, each with "Delivered by" (defaults to Ooredoo Maldives) and a received date.
  Long lists continue on a second page with the table header repeated and the pages numbered.
- **Add a list of items:** type or paste a list into the box under the items, one item per line, and press
  **Add these items** (or Ctrl+Enter). Each line becomes its own row, filling any empty rows first. Blank lines are
  skipped, and bullets or numbering at the start of a line ("•", "-", "1.", "2)") are left out. Up to 100 lines at a time.
- **Items received by:** name, ID No. (kept in capitals), and an "on behalf of" option that prints
  "Name: …, on behalf of …" and "ID No.: … on behalf of …", as on the original sheet.
- **Items handed over by:** name and designation, with an option to start every new sheet with your own details.
- **Signatures** drawn with a finger, stylus or mouse, or left blank to sign the printout.
- **Dates move together:** change the sheet date and the item and signature dates that matched it follow.
- **Download PDF, Print, Share** (Share appears on phones that can share files, e.g. to WhatsApp or email).
  From the claude.ai link only Download PDF is offered, because claude.ai does not let pages print or share; claude.ai
  asks the person to confirm each download.
  Before exporting, the app lists any empty details; those print as blank lines to fill in by hand.
- **Blank form:** More (⋯) → "Download a blank form (PDF)" gives an empty sheet for pen and paper.
- **Fillable PDF form:** More (⋯) → "Download a fillable PDF form" gives the form described above.
- **Saved sheets:** every sheet is saved automatically (see below). Open, search, duplicate (for next week's
  handover: the receiver's details and both signatures are cleared) or delete them under "Saved".
- **Backup:** More (⋯) → back up to a `.json` file and restore it on another device or browser.
- A4 by default, US Letter available (the original sheet was Letter-sized).

## Where the data lives

**From the claude.ai link:** each person's sheets, including signatures and ID numbers, are saved in their own
private area of the artifact's storage, under their claude.ai account. Nobody else who opens the link can see them,
the artifact's owner included. A person's sheets follow them to any device where they open the link. To save, a
person needs **Contributor** access or above when the link is shared with them; with Viewer or Commenter access the
app still works but says "Not saved", so they should download the PDF. If private storage cannot be reached (for
example, signed out), the app falls back to the browser's own storage and says "Saved on this device".

**As a file:** sheets are stored only in the browser that filled them in (`localStorage`). Nothing is sent anywhere.
Clearing the browser's site data deletes them, so back up anything worth keeping. Some locked-down browsers block
storage: the app then says so under the title, and the PDF should be downloaded before the tab is closed.

The status line under the title always says where the open sheet is saved.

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
| `test/e2e.js` | Browser test of the file: fills, signs, exports, reloads, duplicates, paginates |
| `test/claude-mode.js` | Browser test of the claude.ai behaviour, with stand-ins for private storage and downloads |
| `handover-sheet-fillable.pdf` | The fillable PDF form |
| `fillable/build_form.py` | Builds the fillable PDF: the page, the fields, and the pictures of the rows and blocks |
| `fillable/form.js` | The form's script: add and remove rows, move the blocks, link the dates |
| `fillable/ooredoo.py` | The OoredooBrand kit (official logo artwork), copied by machine. Do not edit |
| `fillable/test_chrome.js` | Fills the PDF in Chromium's PDF viewer: typing, adding, removing, the 10-item limit |

## Changing it

Edit the files in `src/`, then rebuild and test:

```bash
python3 build.py
```

```bash
node test/e2e.js /tmp/handover-test
```

```bash
node test/claude-mode.js /tmp/handover-test
```

To rebuild and test the fillable PDF:

```bash
python3 fillable/build_form.py
```

```bash
node fillable/test_chrome.js /tmp/handover-test
```

The tests need Node with Playwright and Chromium. They write the PDFs and screenshots they make into the folder given.
After a rebuild, publish `handover-sheet.html` again as the artifact's `index.html`; its declared capabilities are
`db`, `user`, `downloads` and `ui` (claims: all).
