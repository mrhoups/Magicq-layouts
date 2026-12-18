// Fixture symbols drawn in a unit box centred on 0,0 (1 unit = the layout's fixture size).
// Rotation 0 points the "front" of a fixture down the page (towards the audience).

export const BOX = {
  par: { w: 1, h: 1 },
  wash: { w: 1, h: 1 },
  spot: { w: 1, h: 1 },
  beam: { w: 1, h: 1 },
  profile: { w: 0.56, h: 1.1 },
  bar: { w: 2, h: 0.36 },
  strobe: { w: 1.3, h: 0.62 },
  blinder: { w: 1.1, h: 0.6 },
  panel: { w: 1, h: 1 },
  effect: { w: 1, h: 1 },
};

const hexagon = (r) => Array.from({ length: 6 }, (_, i) => {
  const a = (Math.PI / 3) * i + Math.PI / 6;
  return `${(r * Math.cos(a)).toFixed(3)},${(r * Math.sin(a)).toFixed(3)}`;
}).join(' ');

export function symbolMarkup(sym, fill) {
  const f = `fill="${fill}"`;
  switch (sym) {
    case 'wash':
      return `<circle class="sym" r="0.5" ${f}/><circle class="sym-detail" r="0.4"/>`;
    case 'spot':
      return `<circle class="sym" r="0.5" ${f}/><path class="sym-detail" d="M-0.5 0H-0.38M0.38 0H0.5M0 -0.5V-0.38M0 0.38V0.5"/>`;
    case 'beam':
      return `<circle class="sym" r="0.5" ${f}/><circle class="sym-detail" r="0.4" stroke-dasharray="0.08 0.08"/>`;
    case 'profile':
      return `<rect class="sym" x="-0.22" y="-0.55" width="0.44" height="0.9" rx="0.06" ${f}/><path class="sym" d="M-0.28 0.35H0.28L0.22 0.55H-0.22Z" ${f}/>`;
    case 'bar':
      return `<rect class="sym" x="-1" y="-0.18" width="2" height="0.36" rx="0.05" ${f}/><path class="sym-detail" d="M-0.82 -0.18V0.18M0.82 -0.18V0.18"/>`;
    case 'strobe':
      return `<rect class="sym" x="-0.65" y="-0.31" width="1.3" height="0.62" rx="0.06" ${f}/><path class="sym-detail" d="M-0.65 -0.31L-0.45 0.31M0.65 -0.31L0.45 0.31"/>`;
    case 'blinder':
      return `<rect class="sym" x="-0.55" y="-0.3" width="1.1" height="0.6" rx="0.06" ${f}/>` +
        [[-0.45, -0.2], [0.45, -0.2], [-0.45, 0.2], [0.45, 0.2]].map(([x, y]) => `<circle class="sym-detail" cx="${x}" cy="${y}" r="0.05"/>`).join('');
    case 'panel':
      return `<rect class="sym" x="-0.5" y="-0.5" width="1" height="1" rx="0.05" ${f}/><rect class="sym-detail" x="-0.4" y="-0.4" width="0.8" height="0.8"/>`;
    case 'effect':
      return `<polygon class="sym" points="${hexagon(0.52)}" ${f}/>`;
    case 'par':
    default:
      return `<circle class="sym" r="0.5" ${f}/>`;
  }
}

/** Selection ring that hugs the symbol's box. */
export function ringMarkup(sym) {
  const b = BOX[sym] || BOX.par;
  const pad = 0.14;
  const round = b.w === b.h && sym !== 'panel';
  return round
    ? `<circle class="ring" r="${b.w / 2 + pad}"/>`
    : `<rect class="ring" x="${-b.w / 2 - pad}" y="${-b.h / 2 - pad}" width="${b.w + pad * 2}" height="${b.h + pad * 2}" rx="0.12"/>`;
}

/** Half extents of the symbol in world units after rotation (axis-aligned bounding box). */
export function halfExtents(sym, size, rot = 0) {
  const b = BOX[sym] || BOX.par;
  const a = (rot * Math.PI) / 180;
  const c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  return { hx: ((b.w * c + b.h * s) * size) / 2, hy: ((b.w * s + b.h * c) * size) / 2 };
}
