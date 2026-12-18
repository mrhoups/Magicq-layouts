// Exports that MagicQ can read back in.
//  - Output grid CSV: Outputs window > View Plan > View Grid > Grid Action > Import Grid (gridN.csv)
//  - Vis positions CSV: Patch > View Chans > Import Heads > "Vis only" (XYZ positions for MagicVis)

import { toCSV } from './csv.js';
import { formatDmx } from './patch.js';

/**
 * Quantise layout positions into a MagicQ Output grid of head numbers.
 * Heads that land in an occupied cell are moved to the nearest free cell (reported in `moved`).
 * @param {Array<{headNo:number,x:number,y:number}>} items
 * @param {{cellSize?:number, padding?:number, maxCells?:number}} opts
 */
export function buildGrid(items, { cellSize = 0.5, padding = 1, maxCells = 250 } = {}) {
  if (!items.length) return { cells: [], cols: 0, rows: 0, moved: [], tooBig: false };
  const minX = Math.min(...items.map((i) => i.x));
  const minY = Math.min(...items.map((i) => i.y));
  const place = items.map((i) => ({
    headNo: i.headNo,
    col: Math.round((i.x - minX) / cellSize) + padding,
    row: Math.round((i.y - minY) / cellSize) + padding,
  }));
  const cols = Math.max(...place.map((p) => p.col)) + 1 + padding;
  const rows = Math.max(...place.map((p) => p.row)) + 1 + padding;
  const tooBig = cols > maxCells || rows > maxCells;
  const cells = Array.from({ length: rows }, () => Array(cols).fill(null));
  const moved = [];

  // Place in head-number order so collisions resolve deterministically.
  for (const p of [...place].sort((a, b) => a.headNo - b.headNo)) {
    let { row, col } = p;
    if (cells[row][col] !== null) {
      const spot = nearestFree(cells, row, col);
      if (!spot) continue;
      [row, col] = spot;
      moved.push(p.headNo);
    }
    cells[row][col] = p.headNo;
  }
  return { cells, cols, rows, moved, tooBig };
}

function nearestFree(cells, r0, c0) {
  const rows = cells.length, cols = cells[0].length;
  for (let d = 1; d < Math.max(rows, cols); d++) {
    for (let dr = -d; dr <= d; dr++) {
      for (let dc = -d; dc <= d; dc++) {
        if (Math.max(Math.abs(dr), Math.abs(dc)) !== d) continue;
        const r = r0 + dr, c = c0 + dc;
        if (r >= 0 && c >= 0 && r < rows && c < cols && cells[r][c] === null) return [r, c];
      }
    }
  }
  return null;
}

/** MagicQ grid CSV: one row per grid row, head numbers separated by commas, blank = empty cell. */
export function gridToCSV(cells) {
  return cells.map((r) => r.map((h) => (h === null ? '' : String(h))).join(',')).join('\r\n') + '\r\n';
}

/**
 * Vis-position CSV for MagicQ's "Vis only" head import. MagicQ axes: X across, Y up, Z depth (metres).
 * Plan X -> X, plan Y (down the page, towards the audience) -> Z, layout trim height -> Y.
 */
export function buildVisCSV(headsByNo, layout, { flipX = false, flipZ = false, originX = 0, originY = 0 } = {}) {
  const rows = [['Head No', 'Head Name', 'DMX', 'Head Type', 'X Pos', 'Y Pos', 'Z Pos']];
  const f = (n) => (Math.round(n * 1000) / 1000).toFixed(3);
  for (const item of [...layout.items].sort((a, b) => a.headNo - b.headNo)) {
    const h = headsByNo.get(item.headNo);
    if (!h) continue;
    const x = (item.x - originX) * (flipX ? -1 : 1);
    const z = (item.y - originY) * (flipZ ? -1 : 1);
    rows.push([h.headNo, h.name || '', h.universe ? formatDmx(h, 'dash') : '', h.type || '', f(x), f(item.z ?? layout.height ?? 0), f(z)]);
  }
  return toCSV(rows);
}

/** Paperwork-style patch list for a layout (head no, name, type, DMX, gel). */
export function buildPatchListCSV(headsByNo, layout, dmxFormat = 'dash') {
  const rows = [['Head No', 'Name', 'Manufacturer', 'Type', 'Mode', 'DMX', 'Chans', 'Gel']];
  for (const item of [...layout.items].sort((a, b) => a.headNo - b.headNo)) {
    const h = headsByNo.get(item.headNo);
    if (h) rows.push([h.headNo, h.name, h.manufacturer, h.type, h.mode, formatDmx(h, dmxFormat), h.chans ?? '', h.gel]);
  }
  return toCSV(rows);
}
