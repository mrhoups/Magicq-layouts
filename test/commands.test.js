import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cmd, toRanges, validateCommand } from '../shared/commands.js';
import { encodeCrep, encodeOsc } from '../server/magicq.js';

test('ranges keep selection order and merge ascending runs only', () => {
  assert.deepEqual(toRanges([1, 2, 3, 7, 6, 5]), [[1, 3], [7, 7], [6, 6], [5, 5]]);
  assert.deepEqual(toRanges([10]), [[10, 10]]);
  assert.deepEqual(toRanges([]), []);
});

test('select / deselect commands follow the ChamSys remote protocol', () => {
  assert.deepEqual(cmd.select([5, 6, 7, 8, 9, 10]), ['1,5,10H']);
  assert.deepEqual(cmd.select([12]), ['1,12H']);
  assert.deepEqual(cmd.select([1, 2, 5]), ['1,1,2H', '1,5H']);
  assert.deepEqual(cmd.deselect([3, 4]), ['2,3,4H']);
  assert.deepEqual(cmd.deselectAll(), ['3H']);
  assert.deepEqual(cmd.reselect([4, 3]), ['3H', '1,4H', '1,3H']);
  assert.deepEqual(cmd.selectGroup(7), ['4,7H']);
});

test('programmer commands', () => {
  assert.deepEqual(cmd.intensity(100), ['5,100H']);
  assert.deepEqual(cmd.intensity(150), ['5,100H']);
  assert.deepEqual(cmd.intensity(50, 3), ['5,50,3H']);
  assert.deepEqual(cmd.locate(), ['40H']);
  assert.deepEqual(cmd.clear(), ['9H']);
  assert.deepEqual(cmd.palette('colour', 4), ['11,4H']);
  assert.deepEqual(cmd.loadGrid(2), ['93,2H']);
  assert.deepEqual(cmd.playbackLevel(1, 80), ['1,80L']);
});

test('validation blocks dangerous and malformed commands', () => {
  assert.equal(validateCommand('1,5,10H'), null);
  assert.equal(validateCommand('1G'), null);
  assert.match(validateCommand('91,1H'), /blocked/);
  assert.match(validateCommand('94,1,81,117,105,116H'), /blocked/);
  assert.match(validateCommand('999,1H'), /blocked/);
  assert.match(validateCommand('93,1H'), /grid/i);
  assert.equal(validateCommand('93,1H', { allowGridLoad: true }), null);
  assert.match(validateCommand('1;rm -rf'), /Malformed/);
  assert.match(validateCommand('H'), /Malformed/);
  assert.match(validateCommand(42), /string/);
});

test('CREP packet header', () => {
  const buf = encodeCrep('1,5H', 7, 3);
  assert.equal(buf.toString('latin1', 0, 4), 'PERC'); // 'CREP' as a little-endian long32
  assert.equal(buf.readUInt16LE(4), 0); // version
  assert.equal(buf[6], 7);
  assert.equal(buf[7], 3);
  assert.equal(buf.readUInt16LE(8), 4);
  assert.equal(buf.toString('latin1', 10), '1,5H');
  assert.equal(encodeCrep('x', 256)[6], 0); // sequence wraps at a byte
});

test('OSC /rpc message encoding', () => {
  const buf = encodeOsc('/rpc', '1,5H');
  // "/rpc\0" padded to 8, ",s\0" padded to 4, "1,5H\0" padded to 8
  assert.equal(buf.length, 20);
  assert.equal(buf.toString('latin1', 0, 4), '/rpc');
  assert.equal(buf.toString('latin1', 8, 10), ',s');
  assert.equal(buf.toString('latin1', 12, 16), '1,5H');
  assert.equal(buf[16], 0);
});
