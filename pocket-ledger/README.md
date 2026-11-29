# Pocket Ledger

A phone-first personal finance app: record spending, income and transfers, track account balances,
set monthly budgets per category, and let regular bills and salary add themselves when due.

It is published as a claude.ai artifact (https://claude.ai/artifact/SGAJAZhQgKLHZ5MBWHgSnV) and runs
in the Claude app or a browser.

## Files

- `page.html`: markup and styles. Written without `<html>`/`<head>`/`<body>`; the artifact publisher adds them.
- `core.js`: money and date logic with no DOM (amount parsing, balances, month totals, budgets, repeating dates, CSV, sample data).
- `app.js`: screens, forms and storage.
- `test/core.test.js`: checks for `core.js`. Run with `node pocket-ledger/test/core.test.js`.

## Where data lives

Inside the artifact viewer, each person's ledger is saved to their own private area of the page's
database (`data/users/<their id>/`): one `book` document (currency, accounts, categories, budgets,
repeating entries) and one `m-YYYY-MM` document per month holding that month's entries as a map.
A deleted entry is stored as `null` so a deletion on one device is not undone by another.
Opened anywhere else, the app falls back to the browser's local storage.

## Publishing an update

Publish `page.html` to the artifact URL above with `core.js` and `app.js` as supporting files and the
capabilities `db`, `user` and `downloads`.
