import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseCSV, toCSV, detectDelimiter } from '../shared/csv.js';
import { parsePatchCSV, parseDmx, formatDmx, diffPatch, findDmxConflicts, detectSource } from '../shared/patch.js';

test('CSV parser handles quotes, CRLF, semicolons and BOM', () => {
  assert.deepEqual(parseCSV('\ufeffa,b\r\n"x, y","he said ""hi"""\r\n\r\n'), [['a', 'b'], ['x, y', 'he said "hi"']]);
  assert.equal(detectDelimiter('Head;Name,x'), ';');
  assert.deepEqual(parseCSV('a;b\n1;2', ';'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parseCSV(toCSV([['a,1', 'b"2'], ['', 'c']])), [['a,1', 'b"2'], ['', 'c']]);
});

test('DMX parsing accepts MagicQ and visualiser formats', () => {
  assert.deepEqual(parseDmx('1-001'), { universe: 1, address: 1 });
  assert.deepEqual(parseDmx('2.512'), { universe: 2, address: 512 });
  assert.deepEqual(parseDmx('3/17'), { universe: 3, address: 17 });
  assert.deepEqual(parseDmx('A4-010'), { universe: 4, address: 10 });
  assert.deepEqual(parseDmx('513'), { universe: 2, address: 1 });
  assert.deepEqual(parseDmx('12', '5'), { universe: 5, address: 12 });
  assert.equal(parseDmx(''), null);
  assert.equal(parseDmx('1-600'), null);
  assert.equal(parseDmx('-'), null);
});

test('DMX formatting', () => {
  const h = { universe: 2, address: 7 };
  assert.equal(formatDmx(h, 'dash'), '2-007');
  assert.equal(formatDmx(h, 'dot'), '2.007');
  assert.equal(formatDmx(h, 'slash'), '2/7');
  assert.equal(formatDmx(h, 'absolute'), '519');
  assert.equal(formatDmx({}, 'dash'), '—');
});

test('classic MagicQ "Export Heads" file', () => {
  const r = parsePatchCSV(fs.readFileSync(new URL('../samples/magicq-classic-export.csv', import.meta.url), 'utf8'));
  assert.equal(r.source, 'magicq');
  assert.equal(r.heads.length, 3);
  assert.deepEqual(r.heads.map((h) => h.headNo), [1, 2, 5]);
  assert.equal(r.heads[2].name, 'Finger L');
  assert.equal(r.heads[2].gel, 'R59 Indigo');
  assert.equal(r.heads[2].type, 'Generic_Dimmer');
  assert.deepEqual([r.heads[2].universe, r.heads[2].address], [1, 5]);
});

test('demo patch with positions and channel counts', () => {
  const r = parsePatchCSV(fs.readFileSync(new URL('../samples/demo-patch.csv', import.meta.url), 'utf8'));
  assert.equal(r.heads.length, 38);
  const aura = r.heads.find((h) => h.headNo === 101);
  assert.equal(aura.manufacturer, 'Martin');
  assert.equal(aura.mode, 'Standard');
  assert.equal(aura.chans, 14);
  assert.deepEqual(aura.pos, { x: -5.25, y: 7, z: 1 });
  assert.deepEqual(findDmxConflicts(r.heads), { conflicts: [], overflow: [] });
});

test('Vectorworks export: detection, separate universe column, Y/Z swap, mm scaling', () => {
  const csv = [
    'Channel,Symbol Name,Instrument Type,Purpose,Universe,Address,Num channels,X Position,Y Position,Z Position',
    '10,Spot,Clay Paky_Sharpy,Beams,1,101,16,2000,-3000,7000',
    '11,Spot,Clay Paky_Sharpy,Beams,1,117,16,4000,-3000,7000',
  ].join('\n');
  const r = parsePatchCSV(csv);
  assert.equal(r.source, 'vectorworks');
  assert.equal(r.heads[0].headNo, 10);
  assert.equal(r.heads[0].name, 'Beams');
  assert.deepEqual([r.heads[0].universe, r.heads[0].address, r.heads[0].chans], [1, 101, 16]);
  // VW Y (depth) becomes MagicQ Z, VW Z (height) becomes MagicQ Y; mm -> m
  assert.deepEqual(r.heads[0].pos, { x: 2, y: 7, z: -3 });
});

test('Capture "Channel Report" preamble rows are skipped', () => {
  const csv = 'Channel Report\nMy Show\nFixture ID,Name,Patch,Fixture\n5,Key,1.020,Generic\n';
  const r = parsePatchCSV(csv);
  assert.equal(r.heads.length, 1);
  assert.deepEqual([r.heads[0].headNo, r.heads[0].universe, r.heads[0].address], [5, 1, 20]);
});

test('manual column mapping override', () => {
  const csv = 'A,B,C\n7,Spot,2-010\n';
  const r = parsePatchCSV(csv, { headNo: 0, name: 1, dmx: 2 });
  assert.deepEqual([r.heads[0].headNo, r.heads[0].name, r.heads[0].universe, r.heads[0].address], [7, 'Spot', 2, 10]);
});

test('missing head numbers are assigned and flagged', () => {
  const r = parsePatchCSV('Name,DMX\nA,1-001\nB,1-002\n');
  assert.deepEqual(r.heads.map((h) => h.headNo), [1, 2]);
  assert.ok(r.warnings.some((w) => /head number/i.test(w)));
});

test('DMX conflicts use channel footprints', () => {
  const heads = [
    { headNo: 1, universe: 1, address: 1, chans: 10 },
    { headNo: 2, universe: 1, address: 10, chans: 4 },
    { headNo: 3, universe: 1, address: 14, chans: 1 },
    { headNo: 4, universe: 1, address: 510, chans: 6 },
  ];
  const { conflicts, overflow } = findDmxConflicts(heads);
  assert.deepEqual(conflicts, [[1, 2]]);
  assert.deepEqual(overflow, [4]);
});

test('patch diff for re-sync', () => {
  const a = [{ headNo: 1, universe: 1, address: 1 }, { headNo: 2, universe: 1, address: 2 }];
  const b = [{ headNo: 2, universe: 1, address: 9 }, { headNo: 3, universe: 1, address: 3 }];
  assert.deepEqual(diffPatch(a, b), { added: [3], removed: [1], changed: [2] });
});

test('source detection', () => {
  assert.equal(detectSource(['# of Data Channels', 'Fixture Options']), 'wysiwyg');
  assert.equal(detectSource(['Position on Stage', 'Fixture Library Revision']), 'depence');
  assert.equal(detectSource(['Head No', 'DMX']), 'magicq');
});
