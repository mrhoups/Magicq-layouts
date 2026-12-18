// Arrangement tools for selected fixtures. All functions mutate the given items in place.
// Order is by head number unless noted, so arranged rigs read 1, 2, 3… from left to right.

const r3 = (v) => Math.round(v * 1000) / 1000;
const byHead = (items) => [...items].sort((a, b) => a.headNo - b.headNo);

export function align(items, how) {
  if (items.length < 2) return;
  const xs = items.map((i) => i.x), ys = items.map((i) => i.y);
  const v = {
    left: Math.min(...xs), right: Math.max(...xs), hcentre: (Math.min(...xs) + Math.max(...xs)) / 2,
    top: Math.min(...ys), bottom: Math.max(...ys), vcentre: (Math.min(...ys) + Math.max(...ys)) / 2,
  }[how];
  for (const i of items) {
    if (how === 'left' || how === 'right' || how === 'hcentre') i.x = r3(v);
    else i.y = r3(v);
  }
}

/** Even spacing between the two outermost fixtures, keeping their current order on that axis. */
export function distribute(items, axis) {
  if (items.length < 3) return;
  const k = axis === 'h' ? 'x' : 'y';
  const sorted = [...items].sort((a, b) => a[k] - b[k] || a.headNo - b.headNo);
  const first = sorted[0][k], last = sorted[sorted.length - 1][k];
  sorted.forEach((i, n) => { i[k] = r3(first + ((last - first) * n) / (sorted.length - 1)); });
}

/** Lay out in a straight row (or column) starting from the top-left-most fixture. */
export function row(items, spacing, vertical = false) {
  if (!items.length) return;
  const x0 = Math.min(...items.map((i) => i.x)), y0 = Math.min(...items.map((i) => i.y));
  byHead(items).forEach((i, n) => {
    i.x = r3(vertical ? x0 : x0 + n * spacing);
    i.y = r3(vertical ? y0 + n * spacing : y0);
  });
}

export function grid(items, cols, spacing) {
  if (!items.length) return;
  const x0 = Math.min(...items.map((i) => i.x)), y0 = Math.min(...items.map((i) => i.y));
  byHead(items).forEach((i, n) => {
    i.x = r3(x0 + (n % cols) * spacing);
    i.y = r3(y0 + Math.floor(n / cols) * spacing);
  });
}

/**
 * Arc around the selection's centre. `degrees` is the sweep (360 = full circle).
 * Fixtures are optionally rotated to face the centre.
 */
export function arc(items, radius, degrees = 120, face = false) {
  if (!items.length) return;
  const cx = items.reduce((s, i) => s + i.x, 0) / items.length;
  const cy = items.reduce((s, i) => s + i.y, 0) / items.length + (degrees < 360 ? radius * 0.5 : 0);
  const full = degrees >= 360;
  const sweep = (degrees * Math.PI) / 180;
  const n = items.length;
  // Arc opens downwards (towards the audience), centred on "up".
  const start = -Math.PI / 2 - sweep / 2;
  byHead(items).forEach((i, k) => {
    const t = full ? k / n : n === 1 ? 0.5 : k / (n - 1);
    const a = start + sweep * t;
    i.x = r3(cx + radius * Math.cos(a));
    i.y = r3(cy + radius * Math.sin(a));
    if (face) i.rot = Math.round(((a * 180) / Math.PI + 270) % 360);
  });
}

export function rotate(items, delta) {
  for (const i of items) i.rot = (((i.rot || 0) + delta) % 360 + 360) % 360;
}

export function mirror(items, axis) {
  if (items.length < 2) return;
  const k = axis === 'h' ? 'x' : 'y';
  const lo = Math.min(...items.map((i) => i[k])), hi = Math.max(...items.map((i) => i[k]));
  for (const i of items) {
    i[k] = r3(lo + hi - i[k]);
    if (i.rot) i.rot = axis === 'h' ? (360 - i.rot) % 360 : (540 - i.rot) % 360;
  }
}

/** Reverse which head sits in which spot (positions stay, head order flips). */
export function reverseOrder(items) {
  const pos = byHead(items).map((i) => ({ x: i.x, y: i.y, rot: i.rot }));
  byHead(items).reverse().forEach((i, n) => Object.assign(i, pos[n]));
}
