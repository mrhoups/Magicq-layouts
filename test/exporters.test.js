import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGrid, gridToCSV, buildVisCSV } from '../shared/exporters.js';
import { parseCSV } from '../shared/csv.js';
import { inferSymbol } from '../shared/fixtures.js';

test('grid export quantises positions into MagicQ head-number cells', () => {
  const items = [
    { headNo: 1, x: 0, y: 0 }, { headNo: 2, x: 1, y: 0 }, { headNo: 3, x: 2, y: 0 },
    { headNo: 10, x: 0, y: 1 }, { headNo: 11, x: 2, y: 1 },
  ];
  const g = buildGrid(items, { cellSize: 1, padding: 0 });
  assert.equal(g.cols, 3);
  assert.equal(g.rows, 2);
  assert.equal(gridToCSV(g.cells), '1,2,3\r\n10,,11\r\n');
});

test('grid export pads with empty border cells (for MagicQ "select lines")', () => {
  const g = buildGrid([{ headNo: 5, x: 3, y: 3 }], { cellSize: 0.5, padding: 1 });
  assert.equal(gridToCSV(g.cells), ',,\r\n,5,\r\n,,\r\n');
});

test('grid export nudges colliding heads to the nearest free cell', () => {
  const g = buildGrid([{ headNo: 1, x: 0, y: 0 }, { headNo: 2, x: 0.1, y: 0 }], { cellSize: 1, padding: 1 });
  assert.deepEqual(g.moved, [2]);
  const flat = g.cells.flat().filter((v) => v !== null).sort();
  assert.deepEqual(flat, [1, 2]);
});

test('Vis CSV maps plan to MagicQ axes', () => {
  const heads = new Map([[7, { headNo: 7, name: 'Spot', type: 'BMFL', universe: 1, address: 33 }]]);
  const layout = { height: 6.5, items: [{ headNo: 7, x: 2, y: 3 }, { headNo: 99, x: 0, y: 0 }] };
  const rows = parseCSV(buildVisCSV(heads, layout, { flipZ: true }));
  assert.deepEqual(rows[0], ['Head No', 'Head Name', 'DMX', 'Head Type', 'X Pos', 'Y Pos', 'Z Pos']);
  assert.deepEqual(rows[1], ['7', 'Spot', '1-033', 'BMFL', '2.000', '6.500', '-3.000']);
  assert.equal(rows.length, 2); // head 99 is not in the patch, so it is skipped
});

test('fixture symbol inference', () => {
  assert.equal(inferSymbol({ type: 'Generic_Dimmer' }), 'par');
  assert.equal(inferSymbol({ manufacturer: 'Robe', type: 'BMFL Spot' }), 'spot');
  assert.equal(inferSymbol({ manufacturer: 'Martin', type: 'MAC Aura XB' }), 'wash');
  assert.equal(inferSymbol({ manufacturer: 'Clay Paky', type: 'Sharpy' }), 'beam');
  assert.equal(inferSymbol({ manufacturer: 'GLP', type: 'X4 Bar 20' }), 'bar');
  assert.equal(inferSymbol({ manufacturer: 'Martin', type: 'Atomic 3000 LED' }), 'strobe');
  assert.equal(inferSymbol({ type: 'ETC Source Four' }), 'profile');
  assert.equal(inferSymbol({ type: 'Blinder 4 Lite' }), 'blinder');
  assert.equal(inferSymbol({ type: 'Atmosphere Hazer' }), 'effect');
  // Type wins over a descriptive head name
  assert.equal(inferSymbol({ type: 'Generic_Dimmer', name: 'Front wash' }), 'par');
  assert.equal(inferSymbol({ type: 'Custom thing', name: 'Strobe SL' }), 'strobe');
});
