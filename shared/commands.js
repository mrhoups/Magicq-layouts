// Builders for ChamSys Remote Protocol commands.
// Playback commands:    "<pb>G", "<pb>,<level>L", ...
// Programming commands: "<command number>,<params>H", e.g. "1,5,10H" selects heads 5 to 10.
// Reference: MagicQ manual, "ChamSys Remote Protocol Commands".

export const PROG = {
  SELECT: 1,
  DESELECT: 2,
  DESELECT_ALL: 3,
  SELECT_GROUP: 4,
  INTENSITY: 5,
  SET_ATTR: 6,
  INC_ATTR: 7,
  DEC_ATTR: 8,
  CLEAR: 9,
  POSITION_PALETTE: 10,
  COLOUR_PALETTE: 11,
  BEAM_PALETTE: 12,
  NEXT_HEAD: 30,
  PREV_HEAD: 31,
  ALL_HEADS: 32,
  LOCATE: 40,
  LAMP_ON: 41,
  LAMP_OFF: 42,
  RESET: 43,
  LOAD_GRID: 93,
};

/** Programming commands this app refuses to forward (show load/save, patch import, shutdown, hot takeover). */
export const BLOCKED_PROG = new Set([90, 91, 92, 94, 112, 911, 999]);

const prog = (n, ...params) => [n, ...params.filter((p) => p !== undefined && p !== null)].join(',') + 'H';
const clampInt = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));

/**
 * Collapse head numbers into ranges, preserving the order they were given in
 * (MagicQ selection order drives FX spread and fan), merging only ascending runs.
 * [1,2,3,7,6,5] -> [[1,3],[7,7],[6,6],[5,5]]
 */
export function toRanges(heads) {
  const ranges = [];
  for (const h of heads) {
    const last = ranges[ranges.length - 1];
    if (last && h === last[1] + 1) last[1] = h;
    else ranges.push([h, h]);
  }
  return ranges;
}

const rangeCmds = (cmd, heads) =>
  toRanges(heads.map((h) => clampInt(h, 1, 1e6))).map(([a, b]) => (a === b ? prog(cmd, a) : prog(cmd, a, b)));

export const cmd = {
  select: (heads) => rangeCmds(PROG.SELECT, heads),
  deselect: (heads) => rangeCmds(PROG.DESELECT, heads),
  deselectAll: () => [prog(PROG.DESELECT_ALL)],
  /** Replace MagicQ's selection with exactly these heads, in this order. */
  reselect: (heads) => [prog(PROG.DESELECT_ALL), ...rangeCmds(PROG.SELECT, heads)],
  selectGroup: (group) => [prog(PROG.SELECT_GROUP, clampInt(group, 1, 10000))],
  intensity: (level, time) => [prog(PROG.INTENSITY, clampInt(level, 0, 100), time ? clampInt(time, 0, 3600) : undefined)],
  setAttr: (attr, value, time) => [prog(PROG.SET_ATTR, clampInt(attr, 0, 99), clampInt(value, 0, 65535), time ? clampInt(time, 0, 3600) : undefined)],
  clear: () => [prog(PROG.CLEAR)],
  locate: () => [prog(PROG.LOCATE)],
  allHeads: () => [prog(PROG.ALL_HEADS)],
  nextHead: () => [prog(PROG.NEXT_HEAD)],
  prevHead: () => [prog(PROG.PREV_HEAD)],
  palette: (kind, id) => [prog({ position: PROG.POSITION_PALETTE, colour: PROG.COLOUR_PALETTE, beam: PROG.BEAM_PALETTE }[kind], clampInt(id, 1, 1024))],
  loadGrid: (gridId) => [prog(PROG.LOAD_GRID, clampInt(gridId, 1, 9999))],
  playbackGo: (pb) => [`${clampInt(pb, 1, 202)}G`],
  playbackStop: (pb) => [`${clampInt(pb, 1, 202)}S`],
  playbackLevel: (pb, level) => [`${clampInt(pb, 1, 202)},${clampInt(level, 0, 100)}L`],
};

/**
 * Check a single command string is well formed and allowed.
 * @returns {string|null} an error message, or null when the command is OK
 */
export function validateCommand(c, { allowGridLoad = false } = {}) {
  if (typeof c !== 'string') return 'Command must be a string';
  const s = c.replace(/\s+/g, '');
  if (!/^\d+(,\d+)*[A-Za-z]$/.test(s)) return `Malformed command "${c}"`;
  if (s.length > 64) return 'Command too long';
  if (/h$/i.test(s)) {
    const n = parseInt(s, 10);
    if (BLOCKED_PROG.has(n)) return `Programming command ${n} is blocked by MagicQ Layouts for safety`;
    if (n === PROG.LOAD_GRID && !allowGridLoad) return 'Grid load is only sent by the grid export action';
  }
  return null;
}
