// Turns a MagicQ (or WYSIWYG / Vectorworks / Capture / Depence) patch CSV into heads.
// Column aliases follow the "Supported Column Headings" table in the MagicQ manual,
// plus a few extras seen in MagicQ's own "File and Print Window" exports.

import { parseCSV, detectDelimiter } from './csv.js';

export const FIELDS = {
  headNo: { label: 'Head No / Fixture ID', aliases: ['Head no', 'Headno', 'Hdno', 'Headnum', 'Channel', 'Spot', 'Fixture ID', 'Head', 'Head Number', 'Fixture Number', 'Fixture No'] },
  name: { label: 'Name', aliases: ['Head name', 'Hd name', 'Headname', 'Hdname', 'Purpose', 'Short Name', 'Name'] },
  universe: { label: 'Universe', aliases: ['Universe', 'DMX Line', 'Uni'] },
  dmx: { label: 'DMX address', aliases: ['DMX', 'DMX no', 'DMXno', 'DMX num', 'DMX Address', 'DMX Channel', 'DMX Patch', 'Patch', 'Patch Address', 'Address', 'Addr', 'Start Address', 'DMX Start'] },
  manufacturer: { label: 'Manufacturer', aliases: ['Manufacturer', 'Man', 'Make'] },
  type: { label: 'Head type', aliases: ['Type', 'Head type', 'Headtype', 'Hd type', 'Hdtype', 'Fixture', 'Instrument Type', 'Personality', 'Model'] },
  mode: { label: 'Mode', aliases: ['Mode', 'Head Mode', 'Fixture Mode', 'DMX Mode'] },
  gel: { label: 'Gel', aliases: ['Gel', 'Colour', 'Color', 'Filter'] },
  chans: { label: 'Channel count', aliases: ['Chans', 'Num chans', 'Numchans', '# of Data Channels', 'Num channels', 'Channel Count', 'Channels', 'Footprint'] },
  x: { label: 'X position', aliases: ['X', 'X Location', 'X Pos', 'X Position', 'Position X'] },
  y: { label: 'Y position', aliases: ['Y', 'Y Location', 'Y Pos', 'Y Position', 'Position Y'] },
  z: { label: 'Z position', aliases: ['Z', 'Z Location', 'Z Pos', 'Z Position', 'Position Z'] },
};

const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9#]/g, '');

const ALIAS_INDEX = (() => {
  const map = new Map();
  for (const [field, { aliases }] of Object.entries(FIELDS)) {
    for (const a of aliases) if (!map.has(norm(a))) map.set(norm(a), field);
  }
  return map;
})();

/** Which source application the file most likely came from (affects axis conventions). */
export function detectSource(headers) {
  const h = new Set(headers.map(norm));
  const has = (...names) => names.every((n) => h.has(norm(n)));
  if (has('Position on Stage', 'Fixture Library Revision')) return 'depence';
  if (has('# of Data Channels', 'Fixture Options') || has('Hookup', 'Circuit Name')) return 'wysiwyg';
  if (has('Channel', 'Symbol Name') || has('Channel', 'Vertical Focus Angle')) return 'vectorworks';
  return 'magicq';
}

/** Guess a column index for each field from the header row. */
export function guessMapping(headers) {
  const mapping = {};
  headers.forEach((h, i) => {
    const field = ALIAS_INDEX.get(norm(h));
    if (field && mapping[field] === undefined) mapping[field] = i;
  });
  return mapping;
}

/** Find the header row, skipping Capture's "Channel Report" preamble rows. */
function findHeaderRow(rows) {
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const hits = rows[i].filter((c) => ALIAS_INDEX.has(norm(c))).length;
    if (hits >= 2) return i;
  }
  return 0;
}

/**
 * Parse a DMX address. Accepts "1-001", "1.001", "1/1", "1:1", "A1-001",
 * a plain address with a separate universe, or an absolute channel (e.g. 513 = 2-001).
 */
export function parseDmx(raw, universeRaw) {
  const s = String(raw ?? '').trim();
  if (!s || /^(-|none|unpatched|n\/a)$/i.test(s)) return null;
  const pair = s.match(/^[A-Za-z]?\s*(\d+)\s*[-.:/]\s*(\d+)$/);
  if (pair) return valid(+pair[1], +pair[2]);
  if (/^\d+$/.test(s)) {
    const n = +s;
    const u = parseInt(universeRaw, 10);
    if (Number.isFinite(u) && u > 0) return valid(u, n);
    return valid(Math.floor((n - 1) / 512) + 1, ((n - 1) % 512) + 1);
  }
  return null;
}

function valid(universe, address) {
  if (!(universe >= 1) || !(address >= 1 && address <= 512)) return null;
  return { universe, address };
}

export const DMX_FORMATS = {
  dash: { label: '1-001', fn: (u, a) => `${u}-${String(a).padStart(3, '0')}` },
  dot: { label: '1.001', fn: (u, a) => `${u}.${String(a).padStart(3, '0')}` },
  slash: { label: '1/1', fn: (u, a) => `${u}/${a}` },
  absolute: { label: 'Absolute (513)', fn: (u, a) => String((u - 1) * 512 + a) },
};

export function formatDmx(head, style = 'dash') {
  if (!head || !head.universe || !head.address) return '—';
  return (DMX_FORMATS[style] || DMX_FORMATS.dash).fn(head.universe, head.address);
}

const num = (v) => {
  const n = parseFloat(String(v ?? '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

/** MagicQ auto-scales positions it thinks are in mm or cm; do the same. */
function positionScale(values, source) {
  if (source === 'depence') return 0.01;
  const max = Math.max(0, ...values.filter((v) => v != null).map(Math.abs));
  if (max > 1000) return 0.001;
  if (max > 100) return 0.01;
  return 1;
}

/**
 * Parse patch CSV text.
 * @returns {{ heads, headers, mapping, source, warnings, delimiter }}
 */
export function parsePatchCSV(text, mappingOverride) {
  const delimiter = detectDelimiter(text);
  const rows = parseCSV(text, delimiter);
  if (!rows.length) return { heads: [], headers: [], mapping: {}, source: 'magicq', warnings: ['The file is empty.'], delimiter };

  const headerIdx = findHeaderRow(rows);
  const headers = rows[headerIdx].map((h) => h.trim());
  const source = detectSource(headers);
  const mapping = mappingOverride || guessMapping(headers);
  const dataRows = rows.slice(headerIdx + 1);
  const warnings = [];
  const cell = (row, field) => (mapping[field] === undefined || mapping[field] === null ? '' : (row[mapping[field]] ?? '').trim());

  if (mapping.headNo === undefined) warnings.push('No head number column found: head numbers were assigned in file order.');
  if (mapping.dmx === undefined) warnings.push('No DMX address column found.');

  // Axis convention: we store MagicQ's (X across, Y up, Z depth). Wyg & Vectorworks have Y/Z swapped.
  const swapYZ = source === 'wysiwyg' || source === 'vectorworks';
  const raw = dataRows.map((r) => {
    let x = num(cell(r, 'x')), y = num(cell(r, 'y')), z = num(cell(r, 'z'));
    if (swapYZ) [y, z] = [z, y];
    return { r, x, y, z };
  });
  const scale = positionScale(raw.flatMap((p) => [p.x, p.y, p.z]), source);

  const heads = [];
  const used = new Set();
  let nextAuto = 1;
  raw.forEach(({ r, x, y, z }, i) => {
    let headNo = parseInt(cell(r, 'headNo'), 10);
    const dmx = parseDmx(cell(r, 'dmx'), cell(r, 'universe'));
    if (!Number.isFinite(headNo) || headNo <= 0) {
      if (mapping.headNo !== undefined && !dmx && !cell(r, 'type')) return; // junk / footer row
      while (used.has(nextAuto)) nextAuto++;
      headNo = nextAuto;
      if (mapping.headNo !== undefined) warnings.push(`Row ${headerIdx + i + 2}: missing head number, assigned ${headNo}.`);
    }
    if (used.has(headNo)) warnings.push(`Head ${headNo} appears more than once; later rows were kept as separate heads.`);
    used.add(headNo);
    const chans = parseInt(cell(r, 'chans'), 10);
    const hasPos = x != null || y != null || z != null;
    heads.push({
      headNo,
      name: cell(r, 'name'),
      manufacturer: cell(r, 'manufacturer'),
      type: cell(r, 'type'),
      mode: cell(r, 'mode'),
      gel: cell(r, 'gel'),
      chans: Number.isFinite(chans) && chans > 0 ? chans : null,
      universe: dmx?.universe ?? null,
      address: dmx?.address ?? null,
      pos: hasPos ? { x: (x ?? 0) * scale, y: (y ?? 0) * scale, z: (z ?? 0) * scale } : null,
    });
  });

  heads.sort((a, b) => a.headNo - b.headNo);
  return { heads, headers, mapping, source, warnings, delimiter };
}

/** Compare an old patch with a new one (by head number) for the re-import summary. */
export function diffPatch(oldHeads, newHeads) {
  const before = new Map(oldHeads.map((h) => [h.headNo, h]));
  const after = new Map(newHeads.map((h) => [h.headNo, h]));
  const added = [], removed = [], changed = [];
  for (const [no, h] of after) {
    const o = before.get(no);
    if (!o) added.push(no);
    else if (o.universe !== h.universe || o.address !== h.address || o.type !== h.type || o.name !== h.name || o.mode !== h.mode) changed.push(no);
  }
  for (const no of before.keys()) if (!after.has(no)) removed.push(no);
  return { added, removed, changed };
}

/** Find heads whose DMX footprints overlap. Heads without a channel count are treated as 1 channel. */
export function findDmxConflicts(heads) {
  const patched = heads
    .filter((h) => h.universe && h.address)
    .map((h) => ({ h, start: (h.universe - 1) * 512 + h.address, end: (h.universe - 1) * 512 + h.address + (h.chans || 1) - 1 }))
    .sort((a, b) => a.start - b.start);
  const conflicts = [];
  for (let i = 0; i < patched.length; i++) {
    for (let j = i + 1; j < patched.length && patched[j].start <= patched[i].end; j++) {
      conflicts.push([patched[i].h.headNo, patched[j].h.headNo]);
    }
  }
  const overflow = patched.filter((p) => p.h.address + (p.h.chans || 1) - 1 > 512).map((p) => p.h.headNo);
  return { conflicts, overflow };
}

export function findDuplicateHeadNos(heads) {
  const seen = new Set(), dup = new Set();
  for (const h of heads) (seen.has(h.headNo) ? dup : seen).add(h.headNo);
  return [...dup];
}
