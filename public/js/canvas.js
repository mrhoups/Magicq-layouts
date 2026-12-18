// The plot canvas: SVG rendering of a layout plus all pointer interaction.
// World units are metres. +x is stage left→right as seen from FOH, +y runs down the page (downstage).

import { S, layout, head, mutate, beginGesture, emit, live, symbolFor, typeColour, scheduleSave } from './state.js';
import { formatDmx } from '/shared/patch.js';
import { universeColour, typeKey } from '/shared/fixtures.js';
import { symbolMarkup, ringMarkup, halfExtents, BOX } from './symbols.js';
import { ask } from './ui.js';

const NS = 'http://www.w3.org/2000/svg';
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const round = (v) => Math.round(v * 1000) / 1000;

let svg, gGrid, gBg, gAnn, gFx, gOverlay, vp;
const view = { ox: 0, oy: 0, k: 60 }; // screen = world * k + o
const viewsByLayout = new Map();
let gesture = null;
const pointers = new Map();
let spaceHeld = false;
export const hover = { type: null };

// ---- Setup ------------------------------------------------------------------------------------
export function initCanvas(el) {
  svg = el;
  svg.innerHTML = `<g id="vp"><g id="gGrid"></g><g id="gBg"></g><g id="gAnn"></g><g id="gFx"></g><g id="gOverlay"></g></g>`;
  vp = svg.querySelector('#vp');
  [gGrid, gBg, gAnn, gFx, gOverlay] = ['gGrid', 'gBg', 'gAnn', 'gFx', 'gOverlay'].map((id) => svg.querySelector('#' + id));

  svg.addEventListener('pointerdown', onDown);
  svg.addEventListener('pointermove', onMove);
  svg.addEventListener('pointerup', onUp);
  svg.addEventListener('pointercancel', onCancel);
  svg.addEventListener('wheel', onWheel, { passive: false });
  svg.addEventListener('dblclick', onDblClick);
  svg.addEventListener('contextmenu', (e) => e.preventDefault());
  svg.addEventListener('dragover', (e) => { if (S.mode === 'edit') { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  svg.addEventListener('drop', onDrop);
  window.addEventListener('keydown', (e) => { if (e.code === 'Space' && !isTyping(e)) { spaceHeld = true; svg.style.cursor = 'grab'; } });
  window.addEventListener('keyup', (e) => { if (e.code === 'Space') { spaceHeld = false; svg.style.cursor = ''; } });
  new ResizeObserver(() => renderGrid()).observe(svg);
}

const isTyping = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName);

// ---- View ------------------------------------------------------------------------------------
function applyView() {
  vp.setAttribute('transform', `translate(${view.ox} ${view.oy}) scale(${view.k})`);
  renderGrid();
}

export function toWorld(clientX, clientY) {
  const r = svg.getBoundingClientRect();
  return { x: (clientX - r.left - view.ox) / view.k, y: (clientY - r.top - view.oy) / view.k };
}

export function viewCentre() {
  const r = svg.getBoundingClientRect();
  return toWorld(r.left + r.width / 2, r.top + r.height / 2);
}

export function zoomBy(factor, clientX, clientY) {
  const r = svg.getBoundingClientRect();
  const cx = clientX ?? r.left + r.width / 2;
  const cy = clientY ?? r.top + r.height / 2;
  const w = toWorld(cx, cy);
  view.k = Math.max(4, Math.min(800, view.k * factor));
  view.ox = cx - r.left - w.x * view.k;
  view.oy = cy - r.top - w.y * view.k;
  applyView();
  saveView();
}

export function contentBounds(l = layout()) {
  if (!l) return null;
  const xs = [], ys = [];
  for (const it of l.items) {
    const { hx, hy } = halfExtents(symbolFor(it, head(it.headNo)), l.fixtureSize, it.rot || 0);
    xs.push(it.x - hx, it.x + hx); ys.push(it.y - hy, it.y + hy + l.fixtureSize * 0.7);
  }
  for (const a of l.annotations) {
    if (a.kind === 'truss') { xs.push(a.x1, a.x2); ys.push(a.y1, a.y2); }
    else if (a.kind === 'rect') { xs.push(a.x, a.x + a.w); ys.push(a.y, a.y + a.h); }
    else { xs.push(a.x - 1, a.x + 1); ys.push(a.y - 0.4, a.y + 0.4); }
  }
  if (l.background) { xs.push(l.background.x, l.background.x + l.background.w); ys.push(l.background.y, l.background.y + l.background.h); }
  if (!xs.length) return null;
  return { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) };
}

export function fit() {
  const r = svg.getBoundingClientRect();
  const b = contentBounds();
  if (!b || !r.width) {
    view.k = 60; view.ox = r.width / 2; view.oy = r.height / 2;
  } else {
    const pad = 70;
    const w = Math.max(b.x2 - b.x1, 2), h = Math.max(b.y2 - b.y1, 2);
    view.k = Math.max(4, Math.min(400, Math.min((r.width - pad * 2) / w, (r.height - pad * 2 - 40) / h)));
    view.ox = r.width / 2 - ((b.x1 + b.x2) / 2) * view.k;
    view.oy = r.height / 2 + 20 - ((b.y1 + b.y2) / 2) * view.k;
  }
  applyView();
  saveView();
}

function saveView() { if (S.layoutId) viewsByLayout.set(S.layoutId, { ...view }); }

/** Restore the remembered view for the current layout, or fit it. */
export function showLayout() {
  const v = viewsByLayout.get(S.layoutId);
  if (v) { Object.assign(view, v); applyView(); } else fit();
  render();
}

// ---- Rendering -------------------------------------------------------------------------------
export function render() {
  if (!svg) return;
  renderGrid();
  renderBackground();
  renderAnnotations();
  renderFixtures();
  renderOverlay();
}

function renderGrid() {
  if (!svg) return;
  const l = layout();
  const r = svg.getBoundingClientRect();
  if (!l || !S.prefs.showGrid || !r.width) { gGrid.innerHTML = ''; return; }
  const a = toWorld(r.left, r.top), b = toWorld(r.right, r.bottom);
  const lines = (step, cls) => {
    if (step * view.k < 7) return '';
    let d = '';
    for (let x = Math.floor(a.x / step) * step; x <= b.x; x += step) d += `M${round(x)} ${round(a.y)}V${round(b.y)}`;
    for (let y = Math.floor(a.y / step) * step; y <= b.y; y += step) d += `M${round(a.x)} ${round(y)}H${round(b.x)}`;
    return `<path class="${cls}" d="${d}" fill="none" stroke-width="1" vector-effect="non-scaling-stroke"/>`;
  };
  const g = l.gridSize || 0.5;
  const major = g < 1 ? 1 : g * 5;
  gGrid.innerHTML = lines(g, 'grid-minor') + lines(major, 'grid-major') +
    `<path class="centre-line" d="M0 ${round(a.y)}V${round(b.y)}" stroke-width="1" vector-effect="non-scaling-stroke"/>` +
    `<text x="0.12" y="${round(a.y + 30 / view.k)}" fill="#4a5366" font-size="${round(11 / view.k)}" font-weight="700">CL</text>`;
}

function renderBackground() {
  const bg = layout()?.background;
  gBg.innerHTML = bg?.src
    ? `<image href="${esc(bg.src)}" x="${bg.x}" y="${bg.y}" width="${bg.w}" height="${bg.h}" opacity="${bg.opacity ?? 0.5}" preserveAspectRatio="none" style="pointer-events:none"/>`
    : '';
}

export function fixtureColour(h) {
  if (!h) return '#555';
  if (S.prefs.colorBy === 'universe') return universeColour(h.universe);
  if (S.prefs.colorBy === 'none') return '#c9ced8';
  return typeColour(h);
}

function labelsFor(h, item) {
  const id = String(item.headNo);
  if (!h) return { inner: '?' + id, outer: 'not in patch' };
  const dmx = formatDmx(h, S.prefs.dmxFormat);
  switch (S.prefs.labelMode) {
    case 'dmx': return { inner: dmx, outer: '' };
    case 'both': return { inner: id, outer: dmx };
    case 'name': return { inner: id, outer: h.name || '' };
    case 'type': return { inner: id, outer: (h.type || '').replace(/_/g, ' ') };
    case 'none': return { inner: '', outer: '' };
    default: return { inner: id, outer: '' };
  }
}

export function fixtureMarkup(item, l, { forExport = false } = {}) {
  const h = head(item.headNo);
  const sz = l.fixtureSize || 0.5;
  const sym = symbolFor(item, h);
  const rot = item.rot || 0;
  const box = BOX[sym] || BOX.par;
  const { inner, outer } = labelsFor(h, item);
  const cls = ['fx'];
  if (!forExport) {
    if (S.editSel.has('h:' + item.headNo) && S.mode === 'edit') cls.push('sel');
    if (S.liveSel.includes(item.headNo)) cls.push('live');
    if (hover.type && typeKey(h) !== hover.type) cls.push('dim');
  }
  if (!h) cls.push('missing');

  // Inner label: fit to the (approximately rotated) symbol box.
  const turned = Math.abs(Math.sin((rot * Math.PI) / 180)) > 0.7;
  const bw = turned ? box.h : box.w, bh = turned ? box.w : box.h;
  const fsIn = sz * Math.min(0.44, (bw * 0.74) / Math.max(1, inner.length * 0.62), bh * 0.72);
  const { hy } = halfExtents(sym, sz, rot);
  const fsOut = sz * 0.34;

  let out = `<g class="${cls.join(' ')}" data-h="${item.headNo}" transform="translate(${round(item.x)} ${round(item.y)})">`;
  const fill = fixtureColour(h);
  out += `<g transform="rotate(${rot}) scale(${sz})">${symbolMarkup(sym, fill)}${forExport ? '' : ringMarkup(sym)}</g>`;
  if (inner) out += `<text class="lbl-in" font-size="${round(fsIn)}" stroke="${fill}" stroke-width="${round(fsIn * 0.3)}" paint-order="stroke">${esc(inner)}</text>`;
  if (outer) out += `<text class="lbl-out" y="${round(hy + fsOut * 0.85)}" font-size="${round(fsOut)}" stroke-width="${round(fsOut * 0.28)}">${esc(outer)}</text>`;
  const order = S.liveSel.indexOf(item.headNo);
  if (!forExport && order >= 0 && S.liveSel.length > 1) {
    const r = sz * 0.22;
    out += `<g transform="translate(${round(sz * 0.48)} ${round(-sz * 0.48)})"><circle class="order" r="${round(r)}"/><text class="order-t" font-size="${round(r * 1.1)}">${order + 1}</text></g>`;
  }
  return out + '</g>';
}

export function annotationMarkup(a, { forExport = false } = {}) {
  const sel = !forExport && S.mode === 'edit' && S.editSel.has('a:' + a.id) ? ' sel' : '';
  if (a.kind === 'truss') {
    const w = a.width || 0.3;
    const mx = (a.x1 + a.x2) / 2, my = (a.y1 + a.y2) / 2;
    const ang = (Math.atan2(a.y2 - a.y1, a.x2 - a.x1) * 180) / Math.PI;
    const flip = ang > 90 || ang < -90 ? ang + 180 : ang;
    let s = `<g class="ann${sel}" data-a="${a.id}">`;
    s += `<line class="hit" x1="${a.x1}" y1="${a.y1}" x2="${a.x2}" y2="${a.y2}" stroke-width="${Math.max(w, 0.7)}"/>`;
    s += `<line class="truss" x1="${a.x1}" y1="${a.y1}" x2="${a.x2}" y2="${a.y2}" stroke-width="${w}"/>`;
    s += `<line class="truss-inner" x1="${a.x1}" y1="${a.y1}" x2="${a.x2}" y2="${a.y2}" stroke-width="${w * 0.55}"/>`;
    if (a.label) s += `<text font-size="${a.size || 0.35}" stroke-width="${round((a.size || 0.35) * 0.25)}" transform="translate(${round(mx)} ${round(my)}) rotate(${round(flip)}) translate(0 ${round(-(w / 2 + (a.size || 0.35) * 0.8))})">${esc(a.label)}</text>`;
    if (sel) s += `<circle class="handle" data-handle="1" cx="${a.x1}" cy="${a.y1}" r="${round(7 / view.k)}"/><circle class="handle" data-handle="2" cx="${a.x2}" cy="${a.y2}" r="${round(7 / view.k)}"/>`;
    return s + '</g>';
  }
  if (a.kind === 'rect') {
    let s = `<g class="ann${sel}" data-a="${a.id}"><rect class="area" x="${a.x}" y="${a.y}" width="${a.w}" height="${a.h}"/>`;
    if (a.label) s += `<text font-size="${a.size || 0.4}" stroke-width="${round((a.size || 0.4) * 0.25)}" x="${round(a.x + a.w / 2)}" y="${round(a.y + (a.size || 0.4) * 0.9)}">${esc(a.label)}</text>`;
    if (sel) s += `<circle class="handle" data-handle="br" cx="${a.x + a.w}" cy="${a.y + a.h}" r="${round(7 / view.k)}"/>`;
    return s + '</g>';
  }
  return `<g class="ann${sel}" data-a="${a.id}"><text font-size="${a.size || 0.5}" stroke-width="${round((a.size || 0.5) * 0.25)}" x="${a.x}" y="${a.y}">${esc(a.text || 'Text')}</text></g>`;
}

export function renderFixtures() {
  const l = layout();
  gFx.innerHTML = l ? l.items.map((it) => fixtureMarkup(it, l)).join('') : '';
}

export function renderAnnotations() {
  const l = layout();
  gAnn.innerHTML = l ? l.annotations.map((a) => annotationMarkup(a)).join('') : '';
}

function renderOverlay() {
  if (!gesture) { gOverlay.innerHTML = ''; return; }
  const g = gesture;
  if (g.type === 'marquee' || g.type === 'lasso') {
    const x = Math.min(g.start.x, g.cur.x), y = Math.min(g.start.y, g.cur.y);
    gOverlay.innerHTML = `<rect class="marquee${g.remove ? ' remove' : ''}" x="${x}" y="${y}" width="${Math.abs(g.cur.x - g.start.x)}" height="${Math.abs(g.cur.y - g.start.y)}"/>`;
  } else if (g.type === 'draw' && g.tool === 'truss') {
    gOverlay.innerHTML = `<line class="draft" x1="${g.start.x}" y1="${g.start.y}" x2="${g.cur.x}" y2="${g.cur.y}"/>`;
  } else if (g.type === 'draw' && g.tool === 'rect') {
    const x = Math.min(g.start.x, g.cur.x), y = Math.min(g.start.y, g.cur.y);
    gOverlay.innerHTML = `<rect class="draft" x="${x}" y="${y}" width="${Math.abs(g.cur.x - g.start.x)}" height="${Math.abs(g.cur.y - g.start.y)}"/>`;
  } else gOverlay.innerHTML = '';
}

// ---- Hit testing -----------------------------------------------------------------------------
function itemsInRect(a, b) {
  const l = layout();
  const x1 = Math.min(a.x, b.x), x2 = Math.max(a.x, b.x), y1 = Math.min(a.y, b.y), y2 = Math.max(a.y, b.y);
  return l.items.filter((i) => i.x >= x1 && i.x <= x2 && i.y >= y1 && i.y <= y2);
}

function annsInRect(a, b) {
  const l = layout();
  const x1 = Math.min(a.x, b.x), x2 = Math.max(a.x, b.x), y1 = Math.min(a.y, b.y), y2 = Math.max(a.y, b.y);
  const inside = (x, y) => x >= x1 && x <= x2 && y >= y1 && y <= y2;
  return l.annotations.filter((an) =>
    an.kind === 'truss' ? inside(an.x1, an.y1) && inside(an.x2, an.y2)
      : an.kind === 'rect' ? inside(an.x, an.y) && inside(an.x + an.w, an.y + an.h)
        : inside(an.x, an.y));
}

/** Order items by their projection on a direction, so dragging right-to-left selects in reverse. */
function orderAlong(items, dx, dy) {
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  return [...items].sort((p, q) => (p.x * ux + p.y * uy) - (q.x * ux + q.y * uy) || p.headNo - q.headNo);
}

/** Fixtures hanging on a truss line (within ~1 fixture size), ordered from end 1 to end 2. */
export function itemsOnTruss(a, l = layout()) {
  const dx = a.x2 - a.x1, dy = a.y2 - a.y1;
  const len2 = dx * dx + dy * dy || 1;
  const tol = Math.max(l.fixtureSize * 1.1, (a.width || 0.3));
  return l.items
    .map((i) => {
      const t = ((i.x - a.x1) * dx + (i.y - a.y1) * dy) / len2;
      const px = a.x1 + t * dx, py = a.y1 + t * dy;
      return { i, t, d: Math.hypot(i.x - px, i.y - py) };
    })
    .filter((o) => o.t >= -0.05 && o.t <= 1.05 && o.d <= tol)
    .sort((p, q) => p.t - q.t)
    .map((o) => o.i);
}

// ---- Pointer interaction --------------------------------------------------------------------
function snapVal(v, e) {
  const l = layout();
  if (!l.snap || e.altKey) return v;
  const g = l.gridSize || 0.5;
  return Math.round(v / g) * g;
}

function onDown(e) {
  if (!layout()) return;
  svg.focus({ preventScroll: true });
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

  if (pointers.size === 2) {
    // Two fingers: pinch-zoom and pan. Abandon whatever a single finger started.
    if (gesture?.type === 'move' && gesture.moved) { scheduleSave(); emit('all'); }
    const [p1, p2] = [...pointers.values()];
    gesture = { type: 'pinch', d0: Math.hypot(p2.x - p1.x, p2.y - p1.y), m0: { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 }, v0: { ...view } };
    renderOverlay();
    return;
  }
  if (pointers.size > 2) return;

  const w = toWorld(e.clientX, e.clientY);
  const screen = { x: e.clientX, y: e.clientY };
  if (e.button === 1 || e.button === 2 || spaceHeld) { gesture = { type: 'pan', last: screen }; return; }

  const fxEl = e.target.closest?.('.fx');
  const annEl = e.target.closest?.('.ann');
  const handleEl = e.target.closest?.('.handle');
  const l = layout();

  if (S.mode === 'operate') {
    if (fxEl) gesture = { type: 'tap-fx', headNo: +fxEl.dataset.h, start: w, screen };
    else if (annEl && l.annotations.find((a) => a.id === annEl.dataset.a)?.kind === 'truss') gesture = { type: 'tap-truss', id: annEl.dataset.a, start: w, screen };
    else gesture = { type: 'lasso', start: w, cur: w, screen, remove: e.altKey };
    return;
  }

  // Edit mode
  if (handleEl && annEl) { gesture = { type: 'handle', id: annEl.dataset.a, which: handleEl.dataset.handle, started: false }; return; }
  if (S.tool !== 'select') { gesture = { type: 'draw', tool: S.tool, start: { x: snapVal(w.x, e), y: snapVal(w.y, e) }, cur: w, screen }; return; }

  if (fxEl || annEl) {
    const key = fxEl ? 'h:' + fxEl.dataset.h : 'a:' + annEl.dataset.a;
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;
    let wasSelected = S.editSel.has(key);
    if (additive) {
      if (wasSelected) S.editSel.delete(key); else S.editSel.add(key);
      wasSelected = false;
    } else if (!wasSelected) {
      S.editSel.clear(); S.editSel.add(key);
    }
    emit('selection');
    if (!S.editSel.has(key)) return;
    gesture = { type: 'move', key, start: w, screen, moved: false, wasSelected, orig: captureOrig() };
    return;
  }

  gesture = { type: 'marquee', start: w, cur: w, screen, base: e.shiftKey ? new Set(S.editSel) : new Set() };
  if (!e.shiftKey) { S.editSel.clear(); emit('selection'); }
}

function captureOrig() {
  const l = layout();
  const orig = new Map();
  for (const k of S.editSel) {
    if (k.startsWith('h:')) { const it = l.items.find((i) => i.headNo === +k.slice(2)); if (it) orig.set(k, { x: it.x, y: it.y }); }
    else { const a = l.annotations.find((x) => x.id === k.slice(2)); if (a) orig.set(k, JSON.parse(JSON.stringify(a))); }
  }
  return orig;
}

function onMove(e) {
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (!gesture) return;
  const g = gesture;
  // Capture lazily (on the first move) so plain clicks and double-clicks keep their real target.
  if (!svg.hasPointerCapture(e.pointerId)) { try { svg.setPointerCapture(e.pointerId); } catch { /* pointer gone */ } }

  if (g.type === 'pinch') {
    if (pointers.size < 2) return;
    const [p1, p2] = [...pointers.values()];
    const d = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const m = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
    const k = Math.max(4, Math.min(800, g.v0.k * (d / (g.d0 || 1))));
    const r = svg.getBoundingClientRect();
    const wx = (g.m0.x - r.left - g.v0.ox) / g.v0.k, wy = (g.m0.y - r.top - g.v0.oy) / g.v0.k;
    view.k = k; view.ox = m.x - r.left - wx * k; view.oy = m.y - r.top - wy * k;
    applyView();
    return;
  }
  if (g.type === 'pan') {
    view.ox += e.clientX - g.last.x; view.oy += e.clientY - g.last.y;
    g.last = { x: e.clientX, y: e.clientY };
    applyView();
    return;
  }

  const w = toWorld(e.clientX, e.clientY);
  const dist = g.screen ? Math.hypot(e.clientX - g.screen.x, e.clientY - g.screen.y) : 99;

  if (g.type === 'tap-fx' || g.type === 'tap-truss') {
    // Dragging off a fixture in operate mode turns into a lasso.
    if (dist > 10) gesture = { type: 'lasso', start: g.start, cur: w, screen: g.screen, remove: e.altKey };
    renderOverlay();
    return;
  }
  if (g.type === 'lasso' || g.type === 'draw') { g.cur = w; renderOverlay(); return; }
  if (g.type === 'marquee') {
    g.cur = w;
    S.editSel = new Set([...g.base, ...itemsInRect(g.start, w).map((i) => 'h:' + i.headNo), ...annsInRect(g.start, w).map((a) => 'a:' + a.id)]);
    renderFixtures(); renderAnnotations(); renderOverlay();
    return;
  }
  if (g.type === 'move') {
    if (!g.moved && dist < 4) return;
    if (!g.moved) { beginGesture(); g.moved = true; }
    const l = layout();
    const anchor = g.orig.get(g.key);
    const ax = anchor.x ?? anchor.x1, ay = anchor.y ?? anchor.y1;
    const dx = snapVal(ax + (w.x - g.start.x), e) - ax;
    const dy = snapVal(ay + (w.y - g.start.y), e) - ay;
    for (const [k, o] of g.orig) {
      if (k.startsWith('h:')) {
        const it = l.items.find((i) => i.headNo === +k.slice(2));
        if (it) { it.x = round(o.x + dx); it.y = round(o.y + dy); }
      } else {
        const a = l.annotations.find((x) => x.id === k.slice(2));
        if (!a) continue;
        if (a.kind === 'truss') { a.x1 = round(o.x1 + dx); a.y1 = round(o.y1 + dy); a.x2 = round(o.x2 + dx); a.y2 = round(o.y2 + dy); }
        else { a.x = round(o.x + dx); a.y = round(o.y + dy); }
      }
    }
    renderFixtures(); renderAnnotations();
    emit('moving');
    return;
  }
  if (g.type === 'handle') {
    const a = layout().annotations.find((x) => x.id === g.id);
    if (!a) return;
    if (!g.started) { beginGesture(); g.started = true; }
    const sx = snapVal(w.x, e), sy = snapVal(w.y, e);
    if (g.which === '1') { a.x1 = sx; a.y1 = sy; }
    else if (g.which === '2') { a.x2 = sx; a.y2 = sy; }
    else if (g.which === 'br') { a.w = Math.max(0.2, round(sx - a.x)); a.h = Math.max(0.2, round(sy - a.y)); }
    renderAnnotations();
  }
}

function onUp(e) {
  pointers.delete(e.pointerId);
  const g = gesture;
  if (!g) return;
  if (g.type === 'pinch') { if (pointers.size === 0) { gesture = null; saveView(); } return; }
  gesture = null;
  const l = layout();

  switch (g.type) {
    case 'pan': saveView(); break;
    case 'tap-fx': live.toggle(g.headNo); break;
    case 'tap-truss': {
      const a = l.annotations.find((x) => x.id === g.id);
      if (a) live.add(itemsOnTruss(a, l).map((i) => i.headNo));
      break;
    }
    case 'lasso': {
      if (Math.hypot(e.clientX - g.screen.x, e.clientY - g.screen.y) < 8) break;
      const inside = orderAlong(itemsInRect(g.start, g.cur), g.cur.x - g.start.x, g.cur.y - g.start.y).map((i) => i.headNo);
      if (g.remove || e.altKey) live.remove(inside); else live.add(inside);
      break;
    }
    case 'move':
      if (g.moved) { scheduleSave(); emit('all'); }
      else if (g.wasSelected && S.editSel.size > 1) { S.editSel = new Set([g.key]); emit('selection'); }
      break;
    case 'marquee': emit('selection'); break;
    case 'handle': if (g.started) { scheduleSave(); emit('all'); } break;
    case 'draw': finishDraw(g, e); break;
  }
  renderOverlay();
}

function onCancel(e) {
  pointers.delete(e.pointerId);
  if (gesture?.type === 'move' && gesture.moved) { scheduleSave(); emit('all'); }
  gesture = null;
  renderOverlay();
}

let annSeq = 0;
const newId = () => Date.now().toString(36) + (annSeq++).toString(36);

async function finishDraw(g, e) {
  const end = { x: snapVal(g.cur.x, e), y: snapVal(g.cur.y, e) };
  if (g.tool === 'text') {
    const text = await ask('Text label:', '', { okLabel: 'Add text' });
    if (!text) return;
    mutate((p) => { layout().annotations.push({ id: newId(), kind: 'text', x: round(g.start.x), y: round(g.start.y), text, size: 0.5 }); });
    return;
  }
  if (g.tool === 'truss') {
    if (Math.hypot(end.x - g.start.x, end.y - g.start.y) < 0.3) return;
    const label = await ask('Truss / pipe name (optional):', '', { okLabel: 'Add truss', placeholder: 'e.g. LX1', allowEmpty: true });
    if (label === null) return;
    const id = newId();
    mutate(() => { layout().annotations.push({ id, kind: 'truss', x1: round(g.start.x), y1: round(g.start.y), x2: round(end.x), y2: round(end.y), label, width: 0.3 }); });
    S.editSel = new Set(['a:' + id]);
    emit('selection');
    return;
  }
  if (g.tool === 'rect') {
    const w = Math.abs(end.x - g.start.x), h = Math.abs(end.y - g.start.y);
    if (w < 0.3 || h < 0.3) return;
    const label = await ask('Area label (optional):', '', { okLabel: 'Add area', placeholder: 'e.g. Stage', allowEmpty: true });
    if (label === null) return;
    mutate(() => { layout().annotations.push({ id: newId(), kind: 'rect', x: round(Math.min(end.x, g.start.x)), y: round(Math.min(end.y, g.start.y)), w: round(w), h: round(h), label }); });
  }
}

function onWheel(e) {
  e.preventDefault();
  // Pinch on a trackpad (ctrlKey) or a mouse wheel notch zooms; two-finger scroll pans.
  const mouseWheel = e.deltaMode === 1 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 50 && Number.isInteger(e.deltaY));
  if (e.ctrlKey || e.metaKey || mouseWheel) {
    zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX, e.clientY);
  } else {
    view.ox -= e.deltaX; view.oy -= e.deltaY;
    applyView(); saveView();
  }
}

async function onDblClick(e) {
  if (S.mode !== 'edit') return;
  const annEl = e.target.closest?.('.ann');
  if (!annEl) return;
  const a = layout().annotations.find((x) => x.id === annEl.dataset.a);
  if (!a) return;
  const key = a.kind === 'text' ? 'text' : 'label';
  const val = await ask(a.kind === 'text' ? 'Text:' : 'Label:', a[key] || '', { allowEmpty: a.kind !== 'text' });
  if (val === null) return;
  mutate(() => { a[key] = val; });
}

function onDrop(e) {
  e.preventDefault();
  const data = e.dataTransfer.getData('text/plain');
  const m = /^heads:([\d,]+)$/.exec(data);
  if (!m) return;
  const w = toWorld(e.clientX, e.clientY);
  placeHeads(m[1].split(',').map(Number), { x: snapVal(w.x, e), y: snapVal(w.y, e) });
}

/** Add heads to the current layout in a row starting at `at`. Already-placed heads are skipped. */
export function placeHeads(headNos, at = viewCentre(), { perRow = 24 } = {}) {
  const l = layout();
  if (!l) return 0;
  const placed = new Set(l.items.map((i) => i.headNo));
  const todo = headNos.filter((n) => !placed.has(n));
  if (!todo.length) return 0;
  const g = l.gridSize || 0.5;
  const step = Math.max(g, Math.ceil((l.fixtureSize * 1.6) / g) * g);
  mutate(() => {
    todo.forEach((no, i) => {
      const sym = symbolFor({}, head(no));
      const wide = (BOX[sym]?.w || 1) > 1.2 ? Math.ceil(BOX[sym].w) : 1;
      l.items.push({ headNo: no, x: round(at.x + (i % perRow) * step * wide), y: round(at.y + Math.floor(i / perRow) * step * 1.4), rot: 0 });
    });
  });
  S.editSel = new Set(todo.map((n) => 'h:' + n));
  emit('selection');
  return todo.length;
}

// ---- Export ----------------------------------------------------------------------------------
const EXPORT_CSS = `
.fx .sym{stroke:#111;stroke-width:0.02}
.fx .sym-detail{fill:none;stroke:#111;stroke-width:0.02}
.fx .sym-dark{fill:#111}
.fx text,.ann text,.tb text{font-family:Helvetica,Arial,sans-serif;text-anchor:middle;dominant-baseline:central}
.fx .lbl-in{fill:#111;font-weight:800}
.fx .lbl-out{fill:#111;font-weight:600}
.fx.missing .sym{fill:#fff;stroke:#c00;stroke-dasharray:0.05 0.04}
.ann .truss{stroke:#888;stroke-linecap:round}
.ann .truss-inner{stroke:#fff;stroke-linecap:round}
.ann .area{fill:none;stroke:#999;stroke-dasharray:0.15 0.1;stroke-width:0.03}
.ann text{fill:#444;font-weight:700}
.ann .hit{stroke:none;fill:none}
.tb text{fill:#111}
`;

/** A standalone, printable SVG of the layout (light background, title block and legend). */
export function exportSVG({ title = '', subtitle = '' } = {}) {
  const l = layout();
  const b = contentBounds(l) || { x1: -5, y1: -5, x2: 5, y2: 5 };
  const m = 1;
  const legendTypes = [...new Set(l.items.map((i) => head(i.headNo)).filter(Boolean).map(typeKey))].sort();
  const counts = new Map();
  for (const i of l.items) { const k = typeKey(head(i.headNo)); counts.set(k, (counts.get(k) || 0) + 1); }
  const x = b.x1 - m, y = b.y1 - m, w = b.x2 - b.x1 + m * 2;
  const legendRows = Math.ceil(legendTypes.length / 3);
  const tbH = 1.4 + legendRows * 0.45;
  const h = b.y2 - b.y1 + m * 2 + tbH;
  const scale = 60;
  const bg = l.background?.src ? `<image href="${esc(l.background.src)}" x="${l.background.x}" y="${l.background.y}" width="${l.background.w}" height="${l.background.h}" opacity="${l.background.opacity ?? 0.5}" preserveAspectRatio="none"/>` : '';
  const ty = b.y2 + m;
  let tb = `<g class="tb"><line x1="${x + 0.3}" x2="${x + w - 0.3}" y1="${ty}" y2="${ty}" stroke="#111" stroke-width="0.03"/>`;
  tb += `<text x="${x + 0.4}" y="${ty + 0.45}" font-size="0.42" font-weight="800" style="text-anchor:start">${esc(title)}</text>`;
  tb += `<text x="${x + w - 0.4}" y="${ty + 0.45}" font-size="0.3" style="text-anchor:end">${esc(subtitle)}</text>`;
  legendTypes.forEach((t, i) => {
    const col = i % 3, row = Math.floor(i / 3);
    const lx = x + 0.4 + (col * (w - 0.8)) / 3, ly = ty + 1.05 + row * 0.45;
    tb += `<rect x="${lx}" y="${ly - 0.15}" width="0.3" height="0.3" rx="0.05" fill="${typeColourByKey(t)}" stroke="#111" stroke-width="0.02"/>`;
    tb += `<text x="${lx + 0.45}" y="${ly}" font-size="0.26" style="text-anchor:start">${esc(t)} × ${counts.get(t)}</text>`;
  });
  tb += '</g>';
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="${NS}" viewBox="${x} ${y} ${w} ${h}" width="${Math.round(w * scale)}" height="${Math.round(h * scale)}">
<style>${EXPORT_CSS}</style>
<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff"/>
${bg}
${l.annotations.map((a) => annotationMarkup(a, { forExport: true })).join('')}
${l.items.map((it) => fixtureMarkup(it, l, { forExport: true })).join('')}
${tb}
</svg>`;
}

function typeColourByKey(k) {
  return S.typeColours.get(k) || '#999';
}
