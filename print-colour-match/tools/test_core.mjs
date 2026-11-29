// Engine tests: run core.js over tools/fixtures with pdf-lib from npm.
//   npm install --no-save pdf-lib@1.17.1      (or set NODE_PATH to a folder that has it)
//   node tools/test_core.mjs
// Writes the converted files and a manifest to tools/out/ for tools/check_output.py.
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import path from 'path';
import fs from 'fs';
import assert from 'assert/strict';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const PDFLib = require('pdf-lib');
const core = require('../core.js');
const eng = core.createEngine({ PDFLib });
const FIX = path.join(here, 'fixtures'), OUT = path.join(here, 'out');
fs.mkdirSync(OUT, { recursive: true });

const MATERIALS = core.DEFAULT_MATERIALS.concat([{ id: 'vinyl', name: 'Vinyl', order: 3, overrides: { red: [0, 100, 95, 5], coral: [0, 75, 60, 0] } }]);
const manifest = [];
let passed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const load = (f) => new Uint8Array(fs.readFileSync(path.join(FIX, f)));
const text = (b) => Buffer.from(b).toString('latin1');

/** Scan, classify for a material, convert what is ticked (after an optional tweak), verify, and record for the Python check. */
async function run(file, materialId, tweak) {
  const bytes = load(file);
  const scan = await eng.scan(bytes);
  const cls = core.classify(scan.colours, MATERIALS, materialId);
  const rows = scan.colours.map((c, i) => Object.assign({ colour: c, label: c.label }, cls[i]));
  if (tweak) tweak(rows);
  const mat = MATERIALS.find((m) => m.id === materialId);
  const decisions = {};
  rows.forEach((r) => { if (r.ticked && r.brand && !r.locked) decisions[r.key] = core.codeFor(mat, r.brand).cmyk; });
  const by = (label) => { const r = rows.find((x) => x.label === label); assert.ok(r, 'no colour "' + label + '" in ' + file + ': ' + rows.map((x) => x.label).join('; ')); return r; };
  const out = { bytes, scan, rows, by, decisions };
  if (scan.refusal) return out;
  out.result = await eng.convert(bytes, decisions, { before: scan });
  if (out.result.bytes) {
    out.verify = await eng.verify(out.result);
    const name = file.replace('.pdf', '_' + mat.name + '.pdf');
    fs.writeFileSync(path.join(OUT, name), out.result.bytes);
    manifest.push({ input: 'fixtures/' + file, output: 'out/' + name, decisions });
    out.after = Object.fromEntries(out.verify.after.colours.map((c) => [c.key, c.paints]));
  }
  return out;
}
const good = (r) => { assert.ok(r.result && r.result.bytes, 'nothing was converted'); assert.deepEqual(r.verify.problems, []); };

test('device colours on paper', async () => {
  const r = await run('device.pdf', 'paper');
  assert.deepEqual([r.by('C0 M97 Y100 K0').status, r.by('C0 M97 Y100 K0').ticked], ['change', true]);
  assert.equal(r.by('C0 M100 Y100 K0').status, 'ok');
  assert.equal(r.by('C0 M97 Y75 K0').status, 'ok');                    // Pantone 711 is not red
  assert.equal(r.by('C0 M97 Y75 K0').brand, 'crimson');
  assert.deepEqual([r.by('C0 M95 Y100 K0').status, r.by('C0 M95 Y100 K0').ticked], ['near', true]);
  assert.deepEqual([r.by('C0 M95 Y90 K0').status, r.by('C0 M95 Y90 K0').ticked], ['maybe', false]);
  assert.deepEqual([r.by('RGB 237 / 28 / 36').status, r.by('RGB 255 / 88 / 93').brand], ['change', 'coral']);
  assert.equal(r.by('C0 M0 Y0 K100').ticked, false);                   // K-only black is left alone
  assert.deepEqual([r.by('C40 M40 Y40 K100').status, r.by('C40 M40 Y40 K100').ticked], ['ok', false]);
  assert.equal(r.by('C0 M0 Y0 K0').status, 'other');
  good(r);
  assert.deepEqual(r.after['cmyk|0,1000,1000,0'], { fill: 6, stroke: 2 });   // 3 + house + RGB + near; two strokes
  assert.deepEqual(r.after['cmyk|0,700,580,0'], { fill: 2, stroke: 0 });     // guideline coral + RGB coral
  assert.equal(r.after['cmyk|0,970,1000,0'], undefined);
  assert.deepEqual(r.after['cmyk|200,300,400,100'], { fill: 2, stroke: 0 }); // an unrelated colour is untouched
});

test('device colours on fabric and on a material with its own secondary code', async () => {
  const r = await run('device.pdf', 'fabric');
  assert.deepEqual([r.by('C0 M100 Y100 K0').status, r.by('C0 M100 Y100 K0').ticked], ['change', true]);   // the paper build is wrong on fabric
  good(r);
  assert.deepEqual(r.after['cmyk|40,1000,1000,110'], { fill: 6, stroke: 2 });
  assert.equal(r.after['cmyk|0,1000,1000,0'], undefined);
  const v = await run('device.pdf', 'vinyl');
  assert.deepEqual([v.by('C0 M70 Y58 K0').status, v.by('C0 M70 Y58 K0').ticked], ['change', true]);
  good(v);
  assert.deepEqual(v.after['cmyk|0,750,600,0'], { fill: 2, stroke: 0 });
  assert.deepEqual(v.after['cmyk|0,1000,950,50'], { fill: 6, stroke: 2 });
});

test('colour-managed CMYK: replacement and restoring the space', async () => {
  const r = await run('icc_matrix.pdf', 'paper');
  assert.equal(r.by('C0 M100 Y100 K0 (colour-managed)').status, 'retag');
  good(r);
  const doc = await PDFLib.PDFDocument.load(r.result.bytes);
  const page = doc.getPages()[0].node;
  const content = text(PDFLib.decodePDFRawStream(doc.context.lookup(page.get(PDFLib.PDFName.of('Contents')))).decode());
  assert.equal(content, [
    '/CS0 cs 0 1 1 0 k 20 180 40 40 re f',
    '/CS0 cs 0 0 0 1 scn 70 180 40 40 re f',
    'q 0 1 1 0 k 120 180 40 40 re f Q',
    '0.5 0 0 0 scn 170 180 40 40 re f',
    '0 1 1 0 k 20 130 40 40 re f',
    'q /CS0 cs 0 0 0 1 scn 70 130 40 40 re f Q',
    '/CS0 cs 0 0.5 0 0 scn 120 130 40 40 re f',
    '/CS0 CS 0 1 1 0 K 3 w 170 130 40 40 re S',
    '/CS0 CS 0 0 0 1 SCN 20 80 40 40 re S',
    'BT /F1 14 Tf 0 1 1 0 k 70 90 Td (Red) Tj ET',
    'BT /F1 14 Tf /CS0 cs 0 0 0 1 scn 120 90 Td (Black) Tj ET',
    '/CS0 cs 0 1 1 0 k 170 80 40 40 re f',
    '/CS1 cs 0 1 1 0 k 20 30 40 40 re f',
    '/CS1 cs 0 0 1 scn 70 30 40 40 re f', ''].join('\n'));
  assert.deepEqual(r.after['cmyk*|0,0,0,1000'], { fill: 3, stroke: 1 });
});

test('form XObjects: shared, nested, without resources, inherited paint', async () => {
  const r = await run('forms.pdf', 'paper');
  good(r);
  assert.deepEqual(r.after['cmyk|0,1000,1000,0'], { fill: 3, stroke: 0 });
  assert.deepEqual(r.after['cmyk|600,0,350,0'], { fill: 1, stroke: 0 });
  const bad = await run('form_inherits_space.pdf', 'paper');
  assert.equal(bad.scan.refusal.code, 'form_inherits_space');
  await assert.rejects(eng.convert(bad.bytes, { 'cmyk*|0,970,1000,0': [0, 100, 100, 0] }), (e) => e instanceof core.PcmError && e.code === 'form_inherits_space');
});

test('spot inks: brand Pantones convert, technical inks are locked', async () => {
  const r = await run('spots.pdf', 'paper');
  assert.deepEqual([r.by('Spot ink PANTONE 2035 C, 50% tint').brand, r.by('Spot ink PANTONE 178 C').brand, r.by('Spot ink PANTONE 711 C').brand], ['red', 'coral', 'crimson']);
  assert.deepEqual([r.by('Spot ink CutContour').status, r.by('Spot ink Dieline').status, r.by('Spot ink All').status], ['locked', 'locked', 'locked']);
  assert.deepEqual([r.by('Spot ink Brand Red').status, r.by('Spot ink Brand Red').ticked], ['maybe', false]);
  assert.deepEqual([r.by('Spot ink PANTONE 20355 C').status, r.by('Spot ink PANTONE 20355 C').ticked], ['maybe', false]);   // 20355 is not 2035
  assert.deepEqual(r.by('Spot ink PANTONE 711 C').colour.spot.full, [0, 0.97, 0.75, 0]);       // PostScript tint transform evaluated
  assert.equal(r.scan.notes.initial_colour, 1);                                                // one object painted straight after cs
  good(r);
  assert.deepEqual(r.result.report.spotsRemoved.sort(), ['PANTONE 178 C', 'PANTONE 2035 C', 'PANTONE 711 C']);
  assert.deepEqual(r.after['cmyk|0,1000,1000,0'], { fill: 2, stroke: 0 });
  assert.deepEqual(r.after['cmyk|0,500,500,0'], { fill: 1, stroke: 1 });                       // tints scale
  assert.deepEqual(r.after['spot|CutContour|1000'], { fill: 0, stroke: 1 });
  assert.ok(!Object.keys(r.after).some((k) => k.includes('2035 C')));
});

test('a spot tint that is left alone keeps its ink and gets its space back', async () => {
  const r = await run('spot_partial.pdf', 'paper', (rows) => { rows.find((x) => x.label.includes('30% tint')).ticked = false; });
  good(r);
  assert.deepEqual(r.result.report.spotsRemoved, []);
  assert.deepEqual(r.after['spot|PANTONE 2035 C|300'], { fill: 1, stroke: 0 });
  assert.deepEqual(r.after['cmyk|0,1000,1000,0'], { fill: 2, stroke: 0 });
});

test('page-tree resources, a content stream shared by pages, operands split across streams', async () => {
  const r = await run('structure.pdf', 'paper');
  good(r);
  assert.deepEqual(r.after['cmyk|0,1000,1000,0'], { fill: 3, stroke: 0 });
});

test('RGB export: brand colours, tagged sRGB, stencil mask, RGB group', async () => {
  const r = await run('canva_like.pdf', 'paper');
  assert.equal(r.scan.notes.rgb_group, 1);
  assert.deepEqual([r.by('RGB 0 / 0 / 0').brand, r.by('RGB 0 / 0 / 0').ticked], ['black', false]);
  assert.deepEqual([r.by('RGB 255 / 0 / 0').status, r.by('RGB 255 / 0 / 0').ticked], ['maybe', false]);
  assert.equal(r.by('RGB 240 / 78 / 152 (colour-managed)').brand, 'pink');
  good(r);
  assert.deepEqual(r.after['cmyk|0,1000,1000,0'], { fill: 2, stroke: 1 });                     // square + stencil mask, one stroke
  assert.deepEqual(r.after['cmyk|0,780,80,0'], { fill: 1, stroke: 0 });
});

test('overprint and remapped device colour are reported', async () => {
  const r = await run('overprint.pdf', 'paper');
  assert.equal(r.by('Spot ink PANTONE 2035 C').colour.overprint, true);
  assert.equal(r.by('C0 M97 Y100 K0').colour.overprint, false);
  assert.equal(r.scan.notes.default_space, 1);
  good(r);
});

test('content that is listed, not converted', async () => {
  const r = await run('unconvertibles.pdf', 'paper');
  assert.deepEqual(r.scan.notes, { annotations: 1, images: 3, gradients: 2, pattern_fills: 1, spot_images: 1 });
  assert.deepEqual(r.scan.spotImages, ['PANTONE 2035 C']);
  assert.equal(r.by('Ink mix Magenta + Yellow').locked, true);
  good(r);                                                                                   // the inline image holding " EI " survives
});

test('old Illustrator-style file keeps its version and loses the private copy', async () => {
  const r = await run('ai_like.pdf', 'paper');
  assert.equal(r.scan.notes.illustrator, 1);
  good(r);
  const s = text(r.result.bytes);
  assert.ok(s.startsWith('%PDF-1.3'));
  assert.ok(!s.includes('/ObjStm') && !s.includes('/XRef'), 'a 1.3 file must keep a plain cross-reference table');
  assert.ok(!s.includes('AI12_CompressedData') && !s.includes('/PieceInfo') && !s.includes('/Thumb'));
  assert.ok(s.includes('/TrimBox'));
  assert.equal(r.result.report.illustratorRemoved, true);
});

test('brand poster: mixed sources, then nothing left to do', async () => {
  const r = await run('poster.pdf', 'paper');
  assert.deepEqual([r.by('RGB 240 / 78 / 152').brand, r.by('Spot ink PANTONE 2728 C').brand], ['pink', 'blue']);
  good(r);
  assert.ok(text(r.result.bytes).startsWith('%PDF-1.4'));
  const again = await eng.scan(r.result.bytes);
  const cls = core.classify(again.colours, MATERIALS, 'paper');
  assert.ok(cls.every((c) => !c.ticked), 'a converted file has nothing left to change');
  const none = await eng.convert(r.result.bytes, {}, { before: again });
  assert.equal(none.bytes, null);
  good(await run('poster.pdf', 'fabric'));
});

test('files from other producers: Chromium print, Cairo, compressed object streams', async () => {
  const c = await run('chromium.pdf', 'paper');                       // printed from a browser: RGB throughout, gradients
  assert.equal(c.scan.notes.gradients, 2);
  assert.deepEqual([c.by('RGB 203 / 44 / 48').brand, c.by('RGB 203 / 44 / 48').colour.paints], ['crimson', { fill: 0, stroke: 1 }]);
  good(c);
  assert.ok(text(c.result.bytes).startsWith('%PDF-1.4'));
  const k = await run('cairo.pdf', 'paper');                          // the poster re-distilled by Cairo: brand red arrives as a near-miss RGB
  assert.deepEqual([k.by('RGB 238 / 34 / 35').status, k.by('RGB 238 / 34 / 35').brand], ['near', 'red']);
  good(k);
  const o = await run('objstm.pdf', 'paper');                         // PDF 1.6 with object streams and a cross-reference stream
  good(o);
  assert.ok(text(o.result.bytes).startsWith('%PDF-1.6'));
  assert.deepEqual(o.result.report.spotsRemoved, ['PANTONE 2728 C']);
});

test('files that must be refused', async () => {
  await assert.rejects(eng.scan(load('encrypted.pdf')), (e) => e.code === 'encrypted');
  await assert.rejects(eng.scan(load('truncated.pdf')), (e) => e.code === 'not_pdf');
  await assert.rejects(eng.scan(new Uint8Array([1, 2, 3])), (e) => e.code === 'not_pdf');
  const u = await run('unknown_operator.pdf', 'paper');
  assert.equal(u.scan.refusal.code, 'bad_stream');
  await assert.rejects(eng.convert(u.bytes, u.decisions), (e) => e.code === 'bad_stream');
  good(await run('unbalanced_q.pdf', 'paper'));                                               // extra Q is tolerated, as viewers do
});

test('lexer and tint-transform calculator', () => {
  const ins = core.parseContentStream(core.latin1('q (a\\) b) Tj [1 (x)] TJ /N#20x gs BI /W 1 /IM true ID \x00 EI \x01\x02 EI Q 1 0 0 rg'));
  assert.deepEqual(ins.map((i) => i.op), ['q', 'Tj', 'TJ', 'gs', 'BI', 'Q', 'rg']);
  assert.equal(ins[3].operands[0].name, 'N x');
  assert.equal(ins[4].operands[0].dict.IM, true);
  assert.deepEqual(ins.problems, []);
  assert.ok(core.parseContentStream(core.latin1('1 0 0 rg ) f')).problems.length);
  assert.ok(core.parseContentStream(core.latin1('1 0 0')).problems.length);
  const ps = core.parsePostScript(core.latin1('{dup 0 mul exch dup 0.97 mul exch dup 0.75 mul exch 0 mul}'));
  assert.deepEqual(core.runPostScript(ps, [0.5]), [0, 0.485, 0.375, 0]);
  assert.deepEqual(core.runPostScript(core.parsePostScript(core.latin1('{ dup 0.5 gt { pop 1 } { 2 mul } ifelse 3 1 roll }')), [7, 8, 0.25]), [0.5, 7, 8]);
  assert.equal(core.n(0.97 * 0.5), '0.485');
  assert.deepEqual(core.codeFor(MATERIALS[1], 'red'), { cmyk: [4, 100, 100, 11], source: 'material' });
  assert.deepEqual(core.codeFor(MATERIALS[1], 'navy'), { cmyk: [100, 100, 6, 60], source: 'guideline' });
  assert.deepEqual(core.codeFor({ overrides: { red: [0, 200, 0, 0] } }, 'red').source, 'guideline');   // an invalid code is ignored
});

for (const [name, fn] of tests) {
  try { await fn(); passed++; console.log('ok   ' + name); }
  catch (e) { console.log('FAIL ' + name + '\n     ' + String(e && e.message).split('\n').slice(0, 12).join('\n     ')); }
}
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1));
console.log(passed + ' of ' + tests.length + ' passed; ' + manifest.length + ' converted files written to tools/out/');
process.exit(passed === tests.length ? 0 : 1);
