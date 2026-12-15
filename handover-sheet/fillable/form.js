// Handover Sheet form script. "+ Add item" shows the next table row and moves everything below the table down by
// one row; the round button beside a row removes that row. The builder puts the layout numbers in place of CONFIG:
// max rows, the row height in points, the default "Delivered by", and where each moving field sits with one row.
var HS = /*CONFIG*/;
HS.fields = ['Item ', 'Delivered By ', 'Received Date '];
// An app that runs form scripts but cannot move fields would lay new rows over the blocks below: there the
// buttons stay hidden and the sheet keeps the rows it was saved with.
HS.canMove = !(typeof app !== 'undefined' && app.viewerType === 'PDF.js');
HS.ui = HS.canMove;

function hsCount(doc) {
  var f = doc.getField('Rows'), n = f ? parseInt(f.value, 10) : 1;
  return n >= 1 && n <= HS.max ? n : 1;
}

function hsShow(doc, name, how) {
  var f = doc.getField(name);
  if (f && f.display !== how) f.display = how;
}

function hsLayout(doc, n) {
  var i, k, name, r, f, now, dy = (n - 1) * HS.row;
  for (i = 1; i <= HS.max; i++) {
    var how = i <= n ? display.visible : display.hidden;
    hsShow(doc, 'Row ' + i, how);
    for (k = 0; k < HS.fields.length; k++) hsShow(doc, HS.fields[k] + i, how);
    hsShow(doc, 'Remove ' + i, HS.ui && i <= n && n > 1 ? display.noPrint : display.hidden);
  }
  for (name in HS.move) {
    r = HS.move[name];
    f = doc.getField(name);
    if (!f) continue;
    now = f.rect;
    if (Math.abs(now[1] - (r[1] - dy)) > 0.01 || Math.abs(now[0] - r[0]) > 0.01) {
      how = f.display;
      f.display = display.hidden;          // repaints where it was: some apps only repaint where it goes
      f.rect = [r[0], r[1] - dy, r[2], r[3] - dy];
      f.display = how;
    }
  }
  hsShow(doc, 'Add Item', HS.ui ? display.noPrint : display.hidden);
  f = doc.getField('Rows');
  if (f && f.value !== String(n)) f.value = String(n);
}

function hsAdd(doc) {
  var n = hsCount(doc);
  if (n >= HS.max) {
    app.alert('This sheet has room for ' + HS.max + ' items. Please use a second sheet for the rest.', 3);
    return;
  }
  n += 1;
  var by = doc.getField('Delivered By ' + n), rd = doc.getField('Received Date ' + n), d = doc.getField('Date').value;
  if (!by.value) by.value = HS.by;
  if (d && !rd.value) rd.value = d;
  hsLayout(doc, n);
  doc.getField('Item ' + n).setFocus();
}

function hsRemove(doc, i) {
  var n = hsCount(doc), j, k, item = doc.getField('Item ' + i).value;
  if (n <= 1 || i > n) return;
  if (item && app.alert('Remove "' + item + '" from the sheet?', 2, 2) !== 4) return;
  for (j = i; j < n; j++) {
    for (k = 0; k < HS.fields.length; k++) doc.getField(HS.fields[k] + j).value = doc.getField(HS.fields[k] + (j + 1)).value;
  }
  doc.getField('Item ' + n).value = '';
  doc.getField('Delivered By ' + n).value = HS.by;
  doc.getField('Received Date ' + n).value = '';
  hsLayout(doc, n - 1);
}

// The sheet date fills the other dates that are empty or still match it.
function hsDateChanged(doc, before, after) {
  var names = ['Received By Date', 'Handed Over By Date'], i, f;
  for (i = 1; i <= HS.max; i++) names.push('Received Date ' + i);
  for (i = 0; i < names.length; i++) {
    f = doc.getField(names[i]);
    if (f && (f.value === '' || f.value === before)) f.value = after;
  }
}

// Saved copies carry no buttons, so an app that cannot run them shows none.
function hsSaving(doc, saving) {
  HS.ui = HS.canMove && !saving;
  hsLayout(doc, hsCount(doc));
  if (!saving) doc.dirty = false;
}

try {
  hsLayout(this, hsCount(this));
  this.dirty = false;
} catch (e) {}
