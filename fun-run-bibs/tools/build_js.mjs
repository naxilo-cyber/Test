// Build bibs with the web app's engine under Node, for comparison with the Python script.
//   node tools/build_js.mjs <template.pdf> <list.csv> <start> <out.pdf> [red c,m,y,k | none]
//   node tools/build_js.mjs --inspect <template.pdf>
// Needs pdf-lib on the module path (NODE_PATH), e.g. `npm i pdf-lib@1.17.1` somewhere.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
require(path.join(root, 'assets.js'));
const hbjs = require(path.join(root, 'vendor', 'hbjs.js'));
const core = require(path.join(root, 'core.js'));
const PDFLib = require('pdf-lib');

function csv(text) {                       // small RFC 4180 reader
  const rows = [];
  let row = [], cell = '', q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const engine = await core.createEngine({ assets: globalThis.FRB_ASSETS, PDFLib, hbjs });
if (process.argv[2] === '--inspect') {            // node tools/build_js.mjs --inspect <template.pdf>
  try {
    const info = await engine.inspectTemplate(fs.readFileSync(process.argv[3]));
    console.log(JSON.stringify({ width: info.width, height: info.height, sizeOk: info.sizeOk, fontProblems: info.fontProblems }));
  } catch (e) { console.log(JSON.stringify({ error: e.message })); }
  process.exit(0);
}
const [template, list, start, out, redArg] = process.argv.slice(2);
const sheet = core.parseSheet(csv(fs.readFileSync(list, 'utf8')));
const prep = engine.prepareRows(sheet.entries, Number(start));
const red = redArg === 'none' ? null : redArg ? redArg.split(',') : undefined;
const t0 = Date.now();
const bytes = await engine.build(fs.readFileSync(template), prep.rows, { red });
fs.writeFileSync(out, bytes);
const info = await engine.inspectOutput(bytes);
console.log(JSON.stringify({ out, bibs: prep.rows.length, bytes: bytes.length, ms: Date.now() - t0, info,
  notes: prep.notes.length, unknown: Object.keys(prep.unknown), issues: prep.rows.filter((r) => r.issues.length).map((r) => [r.line, r.issues]) }));
