# Document Maker

One app for three Ooredoo Maldives office documents: **Dispatch Requests**, **Handover Sheets** and **Memos**.
Fill in a form on a phone or a computer, sign on screen (or leave the lines blank for pen), and get a print-ready PDF.

**[`document-maker.html`](document-maker.html)** is the whole app in one file. Download it and open it in any modern
browser (Chrome, Edge, Safari, Firefox). It needs no internet connection and no install, because the fonts, the logo
and the PDF engine are all inside it.

## The three documents

Pick the document at the top of the form. Each tab keeps its own open document, so you can switch between a request,
a sheet and a memo without losing anything.

### Dispatch Request

- **Request details:** request number (filled in for you, e.g. `DR-2026-001`, the next free number for the year),
  date, required-by date, and an **Urgent** switch that adds a red "Urgent" circle beside the title.
- **Requested by:** name, designation, department, contact number, signature and date.
- **Dispatch details:** dispatch from, deliver to (recipient and contact number), organisation or shop,
  address or island, mode of transport (suggestions: speedboat, ferry, cargo boat, domestic flight, seaplane, courier,
  and so on), cost centre and purpose.
- **Items:** description, quantity, unit and remarks. The PDF shows a total quantity when every item has a number.
  Paste a list to add many rows at once; "20 x Caps", "Caps x 20", "Caps - 20 pcs" and "20 pcs Caps" also fill in
  the quantity (and unit).
- **Special instructions** for the store or the courier.
- **Sign-off:** Requested by / Approved by / Dispatched by, side by side. The approver and the store can sign on
  screen or on the printout.

### Handover Sheet

The same form and the same printed layout as the existing Handover Sheet app: date, remarks, the items table
(item, delivered by, received date), "items received by" with ID No. and the "on behalf of" option, and "items handed
over by", each with a signature and date.

### Memo

- **To, CC, From, Date, Reference No.** (filled in for you, e.g. `MEMO-2026-001`) and **Subject**.
- **Text of the memo**, as long as needed: it continues onto more pages, with the subject repeated at the top of
  each later page and the pages numbered. Leave an empty line between paragraphs; start a line with `-` for a
  bullet point or `1.` for a numbered point.
- **Signature block:** your signature, name and designation at the end (switch it off if not needed).
- **Sign-offs:** up to three blocks such as "Approved by", "Recommended by" or "Noted by", each with name,
  designation, signature and date. Leave them blank to sign on paper.

## For all three

- **Live preview** of the page as it will print, beside the form on a computer, behind a Preview button on a phone.
- **My details** (More ⋯): your name, designation, department and contact number fill in the "requested by",
  "handed over by" and "from" fields of every new document.
- **Starting values** (More ⋯): how request and memo numbers start (`DR-`, `MEMO-`), the default "Dispatch from"
  and the default "Delivered by".
- **Download PDF, Print, Share** (Share appears on phones that can share files, such as to WhatsApp or email).
  Before exporting, the app lists any empty details; those print as blank lines to fill in by hand.
- **Blank forms:** More ⋯ → "Download a blank … (PDF)" gives an empty form of the open type for pen and paper.
- **Saved documents:** everything is saved automatically. Open, search, filter by type, duplicate (new number,
  signatures cleared) or delete them under "Saved".
- **Backup:** More ⋯ → back up to a `.json` file and restore it on another device or browser. A backup from the old
  Handover Sheet app restores too: its sheets appear as handover sheets.
- A4 by default, US Letter available.

## Where the data lives

**As a file:** documents are stored only in the browser that filled them in (`localStorage`). Nothing is sent
anywhere. Clearing the browser's site data deletes them, so back up anything worth keeping. Documents saved in the
old Handover Sheet file are not carried over automatically: back them up there and restore the file here.

**From a claude.ai link** (if the app is published as a private artifact): each person's documents, including
signatures and ID numbers, are saved in their own private area of the artifact's storage, under their claude.ai
account. Nobody else who opens the link can see them, the owner included. Print and Share are hidden there, because
claude.ai does not let pages print or share; Download PDF goes through claude.ai's save prompt.

The status line under the title always says where the open document is saved.

## Brand

Built to the Ooredoo brand guideline, through the OoredooBrand kit, the same way as the Handover Sheet:

- Official logo artwork (vector), Outfit ExtraBold for the uppercase titles, Rubik for everything else, brand red
  with white type on the section bars, black type on white.
- The PDF is CMYK: red is built C0 M100 Y100 K0 (the house rule for paper prints), text is 100% K.
- The "Urgent" mark on a dispatch request is the guideline's call-out circle: red, white Rubik Bold, no wider than
  two capital O's of the title.
- The logo sits at the top left, as on the existing handover sheet: these are treated as office forms, like a
  letterhead. If there is an official memo letterhead, the memo layout should follow it instead.
- The fonts hold Latin characters only. Dhivehi (Thaana) or Arabic text will not print correctly.

## Files

| Path | What it is |
|---|---|
| `document-maker.html` | The built app: the only file people need |
| `src/index.html` | Page structure and styles |
| `src/app.js` | The three document types (fields, checks, numbering), saving, signature pad, PDF / print / share |
| `src/layout.js` | The page layouts, shared by the on-screen preview (SVG) and the PDF (jsPDF) |
| `src/logo.js` | Official logo path data. Do not edit |
| `fonts/` | Rubik Regular and Bold, Outfit ExtraBold: Latin subsets, SIL Open Font Licence |
| `vendor/` | jsPDF 4.2.1 (MIT) |
| `build.py` | Bundles everything into `document-maker.html` |
| `test/e2e.js` | Browser test of the file: all three types, signing, PDFs, reload, numbering, duplicates, blank forms, backups |
| `test/claude-mode.js` | Browser test of the claude.ai behaviour, with stand-ins for private storage and downloads |

## Changing it

Edit the files in `src/`, then rebuild and test:

```bash
python3 build.py
```

```bash
node test/e2e.js /tmp/document-maker-test
```

```bash
node test/claude-mode.js /tmp/document-maker-test
```

The tests need Node with Playwright and Chromium, and `pdftotext`, `pdfinfo` and `pdftoppm` (Poppler). They write
the PDFs and screenshots they make into the folder given.

To add a field, add it to the type's `create`, `normalise` and `form` in `src/app.js`, and print it in that type's
layout function in `src/layout.js`.
