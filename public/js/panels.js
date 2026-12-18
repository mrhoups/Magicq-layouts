// Left panel (patch list, checks, legend) and right panel (edit inspector / operate controls).

import { S, layout, head, mutate, emit, live, setPref, placedSet, symbolFor, sendCommands, nextPageColour, pageColour, PAGE_COLOURS } from './state.js';
import { formatDmx, findDmxConflicts, findDuplicateHeadNos } from '/shared/patch.js';
import { SYMBOLS, typeKey } from '/shared/fixtures.js';
import { cmd } from '/shared/commands.js';
import { placeHeads, viewCentre, hover, renderFixtures, itemsOnTruss } from './canvas.js';
import * as arrange from './arrange.js';
import { toast, pickImage, ask, confirmBox } from './ui.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (sel, root = document) => root.querySelector(sel);

// ===== Left: patch list ========================================================================
let lastClicked = null;
const collapsed = new Set();

export function initLeftPanel() {
  const list = $('#patchList');
  $('#patchSearch').addEventListener('input', renderPatchList);
  $('#unplacedOnly').checked = S.prefs.unplacedOnly;
  $('#unplacedOnly').addEventListener('change', (e) => { setPref('unplacedOnly', e.target.checked); renderPatchList(); });

  list.addEventListener('click', (e) => {
    const grp = e.target.closest('.patch-group');
    if (grp) {
      const t = grp.dataset.type;
      if (S.mode === 'operate') { selectTypeLive(t); return; }
      if (collapsed.has(t)) collapsed.delete(t); else collapsed.add(t);
      renderPatchList();
      return;
    }
    const row = e.target.closest('.patch-row');
    if (!row) return;
    const no = +row.dataset.h;
    if (S.mode === 'operate') { live.toggle(no); return; }
    const visible = [...list.querySelectorAll('.patch-row')].map((r) => +r.dataset.h);
    if (e.shiftKey && lastClicked !== null) {
      const a = visible.indexOf(lastClicked), b = visible.indexOf(no);
      if (a >= 0 && b >= 0) for (const n of visible.slice(Math.min(a, b), Math.max(a, b) + 1)) S.patchSel.add(n);
    } else if (e.metaKey || e.ctrlKey) {
      if (S.patchSel.has(no)) S.patchSel.delete(no); else S.patchSel.add(no);
    } else {
      S.patchSel = new Set([no]);
    }
    lastClicked = no;
    // Mirror onto the canvas selection for heads that are placed.
    const placed = placedSet();
    S.editSel = new Set([...S.patchSel].filter((n) => placed.has(n)).map((n) => 'h:' + n));
    emit('selection');
  });

  list.addEventListener('dragstart', (e) => {
    const row = e.target.closest('.patch-row');
    if (!row) return;
    const no = +row.dataset.h;
    const nos = S.patchSel.has(no) ? [...S.patchSel].sort((a, b) => a - b) : [no];
    e.dataTransfer.setData('text/plain', 'heads:' + nos.join(','));
    e.dataTransfer.effectAllowed = 'copy';
  });

  $('#btnPlaceSel').addEventListener('click', () => {
    const nos = [...S.patchSel].sort((a, b) => a - b);
    if (!nos.length) return toast('Select rows in the patch list first (shift-click for a range).');
    const n = placeHeads(nos, viewCentre());
    toast(n ? `Placed ${n} head${n > 1 ? 's' : ''}` : 'Those heads are already on this layout');
  });

  $('#btnPlaceAll').addEventListener('click', placeAllByType);

  $('#issuesList').addEventListener('click', (e) => {
    const el = e.target.closest('[data-heads]');
    if (!el) return;
    const nos = el.dataset.heads.split(',').map(Number);
    S.patchSel = new Set(nos);
    S.editSel = new Set(nos.filter((n) => placedSet().has(n)).map((n) => 'h:' + n));
    $('#patchSearch').value = '';
    emit('selection');
  });

  const legend = $('#legendList');
  legend.addEventListener('mouseover', (e) => {
    const t = e.target.closest('.legend-row')?.dataset.type ?? null;
    if (hover.type !== t) { hover.type = t; renderFixtures(); }
  });
  legend.addEventListener('mouseleave', () => { hover.type = null; renderFixtures(); });
  legend.addEventListener('click', (e) => {
    const t = e.target.closest('.legend-row')?.dataset.type;
    if (!t) return;
    if (S.mode === 'operate') selectTypeLive(t);
    else {
      S.editSel = new Set(layout().items.filter((i) => typeKey(head(i.headNo)) === t).map((i) => 'h:' + i.headNo));
      emit('selection');
    }
  });
}

function selectTypeLive(t) {
  const l = layout();
  const nos = l.items.filter((i) => typeKey(head(i.headNo)) === t).map((i) => i.headNo).sort((a, b) => a - b);
  live.add(nos);
}

function placeAllByType() {
  const l = layout();
  const placed = placedSet(l);
  const groups = new Map();
  for (const h of S.project.patch) {
    if (placed.has(h.headNo)) continue;
    const k = typeKey(h);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(h.headNo);
  }
  if (!groups.size) return toast('Every head is already on this layout');
  const c = viewCentre();
  const b = l.items.length ? Math.max(...l.items.map((i) => i.y)) + 1.5 : c.y;
  const x0 = l.items.length ? Math.min(...l.items.map((i) => i.x)) : c.x - 6;
  let y = b;
  let total = 0;
  for (const [, nos] of [...groups].sort()) {
    total += placeHeads(nos, { x: Math.round(x0), y: Math.round(y * 2) / 2 });
    y += Math.ceil(nos.length / 24) * 1.5;
  }
  S.editSel = new Set();
  emit('selection');
  toast(`Placed ${total} heads, one row per fixture type`);
}

export function renderPatchList() {
  const list = $('#patchList');
  const p = S.project;
  if (!p) { list.innerHTML = ''; return; }
  const q = $('#patchSearch').value.trim().toLowerCase();
  const placed = placedSet();
  const liveSet = new Set(S.liveSel);
  const fmt = S.prefs.dmxFormat;
  const match = (h) => !q || [h.headNo, formatDmx(h, fmt), formatDmx(h, 'absolute'), h.name, h.type, h.manufacturer, h.mode, h.gel]
    .some((v) => String(v ?? '').toLowerCase().includes(q));

  const groups = new Map();
  for (const h of p.patch) {
    if (S.prefs.unplacedOnly && placed.has(h.headNo)) continue;
    if (!match(h)) continue;
    const k = typeKey(h);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(h);
  }
  const editable = S.mode === 'edit';
  let html = '';
  for (const [t, heads] of [...groups].sort((a, b) => a[0].localeCompare(b[0]))) {
    const onLayout = heads.filter((h) => placed.has(h.headNo)).length;
    html += `<div class="patch-group" data-type="${esc(t)}" title="${S.mode === 'operate' ? 'Select all of this type on the layout' : 'Collapse / expand'}"><span><i style="background:${S.typeColours.get(t)}"></i>${esc(t)}</span><span>${onLayout}/${heads.length}</span></div>`;
    if (collapsed.has(t) && !q) continue;
    for (const h of heads) {
      const cls = ['patch-row', placed.has(h.headNo) && 'placed', S.patchSel.has(h.headNo) && 'sel', liveSet.has(h.headNo) && 'live'].filter(Boolean).join(' ');
      html += `<div class="${cls}" data-h="${h.headNo}" draggable="${editable}"><span class="dot"></span><span class="id">${h.headNo}</span><span class="dmx">${formatDmx(h, fmt)}</span><span class="desc">${esc(h.name || '')} <small>${esc(h.mode || '')}</small></span></div>`;
    }
  }
  if (!p.patch.length) html = '<p class="muted" style="padding:10px">No patch yet. Import a CSV exported from MagicQ.</p>';
  else if (!html) html = '<p class="muted" style="padding:10px">No heads match.</p>';
  list.innerHTML = html;
}

export function renderIssues() {
  const p = S.project;
  const box = $('#issuesList');
  if (!p) return;
  const out = [];
  const { conflicts, overflow } = findDmxConflicts(p.patch);
  for (const [a, b] of conflicts.slice(0, 50)) out.push(`<div class="issue" data-heads="${a},${b}">DMX overlap: head ${a} and head ${b}</div>`);
  if (conflicts.length > 50) out.push(`<div class="issue">…and ${conflicts.length - 50} more overlaps</div>`);
  if (overflow.length) out.push(`<div class="issue" data-heads="${overflow}">Footprint runs past channel 512: ${overflow.slice(0, 12).join(', ')}${overflow.length > 12 ? '…' : ''}</div>`);
  const dup = findDuplicateHeadNos(p.patch);
  if (dup.length) out.push(`<div class="issue" data-heads="${dup}">Duplicate head numbers: ${dup.join(', ')}</div>`);
  const unpatched = p.patch.filter((h) => !h.universe).map((h) => h.headNo);
  if (unpatched.length) out.push(`<div class="issue" data-heads="${unpatched}">${unpatched.length} head(s) without a DMX address</div>`);
  const missing = (layout()?.items || []).filter((i) => !S.headsByNo.has(i.headNo)).map((i) => i.headNo);
  if (missing.length) out.push(`<div class="issue" data-heads="${missing}">On this layout but no longer in the patch: ${missing.join(', ')}</div>`);
  const noChans = p.patch.filter((h) => !h.chans).length;
  if (p.patch.length && noChans === p.patch.length) out.push('<div class="issue ok" style="color:var(--muted)">No channel counts in the import, so overlaps only check start addresses. Add a "Chans" column in MagicQ\'s export for full checks.</div>');
  if (!out.length) out.push('<div class="issue ok">No problems found</div>');
  box.innerHTML = out.join('');
  const n = conflicts.length + dup.length + missing.length + (overflow.length ? 1 : 0);
  $('#issuesCount').textContent = n ? String(n) : '';
}

export function renderLegend() {
  const l = layout();
  if (!l) return;
  const counts = new Map();
  for (const i of l.items) { const k = typeKey(head(i.headNo)); counts.set(k, (counts.get(k) || 0) + 1); }
  const html = [...counts].sort((a, b) => a[0].localeCompare(b[0]))
    .map(([t, n]) => `<div class="legend-row" data-type="${esc(t)}" title="${S.mode === 'operate' ? 'Select all on MagicQ' : 'Select all on layout'}"><i style="background:${S.typeColours.get(t) || '#555'}"></i><span>${esc(t)}</span><small>${n}</small></div>`)
    .join('');
  $('#legendList').innerHTML = html || '<p class="muted">Nothing placed yet.</p>';
}

// ===== Right panel =============================================================================
export function initRightPanel() {
  const panel = $('#rightPanel');
  panel.addEventListener('click', onRightClick);
  panel.addEventListener('change', onRightChange);
  panel.addEventListener('input', (e) => {
    if (e.target.id === 'intensity') {
      $('#intensityVal').textContent = e.target.value + '%';
      throttledIntensity(+e.target.value);
    }
    if (e.target.dataset.field === 'bg.opacity') {
      const l = layout();
      if (l.background) { l.background.opacity = +e.target.value; document.querySelector('#gBg image')?.setAttribute('opacity', e.target.value); }
    }
  });
}

let intensityTimer = null, pendingLevel = null;
function throttledIntensity(level) {
  pendingLevel = level;
  if (intensityTimer) return;
  sendCommands(cmd.intensity(level));
  pendingLevel = null;
  intensityTimer = setTimeout(() => {
    intensityTimer = null;
    if (pendingLevel !== null) throttledIntensity(pendingLevel);
  }, 120);
}

export function renderRightPanel() {
  const panel = $('#rightPanel');
  if (!S.project || !layout()) { panel.innerHTML = ''; return; }
  panel.innerHTML = S.mode === 'operate' ? operateHTML() : editHTML();
}

function selectedItems() {
  const l = layout();
  return l.items.filter((i) => S.editSel.has('h:' + i.headNo));
}
function selectedAnns() {
  const l = layout();
  return l.annotations.filter((a) => S.editSel.has('a:' + a.id));
}

function editHTML() {
  const l = layout();
  const items = selectedItems();
  const anns = selectedAnns();
  let html = '';

  if (items.length === 1) {
    const it = items[0];
    const h = head(it.headNo);
    html += `<div class="card"><h3>Head ${it.headNo}</h3>
      <dl class="kv">
        <dt>Name</dt><dd>${esc(h?.name || '—')}</dd>
        <dt>Type</dt><dd>${esc([h?.manufacturer, h?.type].filter(Boolean).join(' ') || '—')}</dd>
        <dt>Mode</dt><dd>${esc(h?.mode || '—')}</dd>
        <dt>DMX</dt><dd>${h ? formatDmx(h, S.prefs.dmxFormat) : '—'}${h?.chans ? ` (${h.chans} ch)` : ''}</dd>
        ${h?.gel ? `<dt>Gel</dt><dd>${esc(h.gel)}</dd>` : ''}
      </dl>
      <div class="grid3">
        <label class="muted">X (m)<input type="number" step="0.05" data-field="item.x" value="${it.x}"></label>
        <label class="muted">Y (m)<input type="number" step="0.05" data-field="item.y" value="${it.y}"></label>
        <label class="muted">Rot °<input type="number" step="15" data-field="item.rot" value="${it.rot || 0}"></label>
      </div>
      ${symbolSelect(items)}
    </div>`;
  } else if (items.length > 1) {
    html += `<div class="card"><h3>${items.length} heads selected</h3>${symbolSelect(items)}</div>`;
  }

  if (items.length) {
    html += `<div class="card"><h3>Arrange</h3>
      <div class="grid3">
        <button class="small" data-act="align:left" title="Align left">⇤ Left</button>
        <button class="small" data-act="align:hcentre" title="Align centres horizontally">↔ Centre</button>
        <button class="small" data-act="align:right" title="Align right">Right ⇥</button>
        <button class="small" data-act="align:top" title="Align top">⤒ Top</button>
        <button class="small" data-act="align:vcentre" title="Align middles vertically">↕ Middle</button>
        <button class="small" data-act="align:bottom" title="Align bottom">⤓ Bottom</button>
      </div>
      <div class="grid2">
        <button class="small" data-act="dist:h">Distribute ↔</button>
        <button class="small" data-act="dist:v">Distribute ↕</button>
      </div>
      <div class="row"><label>Spacing m<input type="number" id="arrSpacing" step="0.1" min="0.1" value="${(l.fixtureSize * 1.6).toFixed(1)}"></label>
        <button class="small" data-act="row">Row</button><button class="small" data-act="col">Column</button></div>
      <div class="row"><label>Columns<input type="number" id="arrCols" min="1" value="${Math.max(1, Math.ceil(Math.sqrt(items.length)))}"></label>
        <button class="small" data-act="grid">Grid</button></div>
      <div class="row"><label>Radius m<input type="number" id="arrRadius" step="0.5" min="0.5" value="4"></label>
        <label>Sweep °<input type="number" id="arrSweep" step="10" min="10" max="360" value="120"></label>
        <label class="check" style="flex-direction:row"><input type="checkbox" id="arrFace"> Face centre</label></div>
      <div class="grid2"><button class="small" data-act="arc">Arc</button><button class="small" data-act="circle">Circle</button></div>
      <div class="grid4">
        <button class="small" data-act="rot:-45" title="Rotate −45°">⟲ 45</button>
        <button class="small" data-act="rot:45" title="Rotate +45°">⟳ 45</button>
        <button class="small" data-act="mirror:h" title="Mirror left/right">Mirror ↔</button>
        <button class="small" data-act="reverse" title="Swap head order, keep positions">Reverse #</button>
      </div>
      <button class="danger small" data-act="remove">Remove from layout (Del)</button>
    </div>`;
  }

  if (anns.length === 1) {
    const a = anns[0];
    html += `<div class="card"><h3>${a.kind === 'truss' ? 'Truss / pipe' : a.kind === 'rect' ? 'Area' : 'Text'}</h3>
      ${a.kind === 'text'
        ? `<label class="muted">Text<input data-field="ann.text" value="${esc(a.text)}"></label>`
        : `<label class="muted">Label<input data-field="ann.label" value="${esc(a.label || '')}"></label>`}
      <div class="grid2">
        <label class="muted">Text size m<input type="number" step="0.05" min="0.1" data-field="ann.size" value="${a.size || (a.kind === 'text' ? 0.5 : 0.35)}"></label>
        ${a.kind === 'truss' ? `<label class="muted">Width m<input type="number" step="0.05" min="0.05" data-field="ann.width" value="${a.width || 0.3}"></label>` : ''}
      </div>
      ${a.kind === 'truss' ? '<button class="small" data-act="hang">Select heads on this truss</button>' : ''}
      <button class="danger small" data-act="remove">Delete</button>
    </div>`;
  } else if (anns.length > 1) {
    html += `<div class="card"><h3>${anns.length} annotations</h3><button class="danger small" data-act="remove">Delete</button></div>`;
  }

  const bg = l.background;
  html += `<div class="card"><h3>Layout</h3>
    <label class="muted">Name<input data-field="layout.name" value="${esc(l.name)}"></label>
    <div class="muted" style="font-size:12px">Page colour</div>
    ${swatchesHTML(pageColour(l), 'colour')}
    <div class="grid3">
      <label class="muted">Fixture m<input type="number" step="0.05" min="0.1" data-field="layout.fixtureSize" value="${l.fixtureSize}"></label>
      <label class="muted">Grid m<input type="number" step="0.05" min="0.05" data-field="layout.gridSize" value="${l.gridSize}"></label>
      <label class="muted" title="Height used when exporting XYZ positions to MagicVis">Trim m<input type="number" step="0.5" data-field="layout.height" value="${l.height ?? 6}"></label>
    </div>
    <div class="row">
      <label class="check" style="flex-direction:row"><input type="checkbox" data-field="layout.snap" ${l.snap ? 'checked' : ''}> Snap to grid</label>
      <label class="check" style="flex-direction:row"><input type="checkbox" data-field="pref.showGrid" ${S.prefs.showGrid ? 'checked' : ''}> Show grid</label>
    </div>
    <div class="row"><button class="small" data-act="bg:load">${bg ? 'Replace' : 'Add'} background plot</button>${bg ? '<button class="small" data-act="bg:clear">Remove</button>' : ''}</div>
    ${bg ? `<div class="grid3">
      <label class="muted">Width m<input type="number" step="0.5" min="1" data-field="bg.w" value="${bg.w}"></label>
      <label class="muted">X m<input type="number" step="0.5" data-field="bg.x" value="${bg.x}"></label>
      <label class="muted">Y m<input type="number" step="0.5" data-field="bg.y" value="${bg.y}"></label>
    </div>
    <label class="muted">Opacity<input type="range" min="0.05" max="1" step="0.05" data-field="bg.opacity" value="${bg.opacity ?? 0.5}"></label>` : ''}
    <div class="row"><button class="small" data-act="layout:dup">Duplicate layout</button><button class="small danger" data-act="layout:del">Delete layout</button></div>
    <p class="muted" style="margin:0">${l.items.length} heads on this layout. Top of the page is upstage; CL is centre line.</p>
  </div>`;
  return html;
}

export function swatchesHTML(current, act) {
  return `<div class="swatches" role="radiogroup" aria-label="Page colour">${PAGE_COLOURS.map((c) => `<button type="button" class="swatch${c === current ? ' on' : ''}" data-act="${act}:${c}" style="--c:${c}" role="radio" aria-checked="${c === current}" title="${c}"></button>`).join('')}</div>`;
}

function symbolSelect(items) {
  const cur = new Set(items.map((i) => i.symbol || ''));
  const val = cur.size === 1 ? [...cur][0] : '__mixed';
  const auto = items.length === 1 ? ` (${SYMBOLS[symbolFor({}, head(items[0].headNo))]})` : '';
  return `<label class="muted">Symbol<select data-field="item.symbol">
    ${val === '__mixed' ? '<option value="__mixed" selected>Mixed</option>' : ''}
    <option value="" ${val === '' ? 'selected' : ''}>Automatic${esc(auto)}</option>
    ${Object.entries(SYMBOLS).map(([k, v]) => `<option value="${k}" ${val === k ? 'selected' : ''}>${v}</option>`).join('')}
  </select></label>`;
}

function operateHTML() {
  const l = layout();
  const n = S.liveSel.length;
  const sets = S.project.sets || [];
  return `
  <div class="card">
    <h3>Selected on MagicQ <span class="muted">${n}</span></h3>
    <div class="sel-chips">${n ? S.liveSel.map((h) => `<span>${h}</span>`).join('') : '<span class="muted" style="background:none;color:var(--muted)">Tap fixtures, or drag a box. Alt-drag removes.</span>'}</div>
    <div class="grid2">
      <button class="big" data-act="live:clear">Clear sel.</button>
      <button class="big" data-act="live:all">All on layout</button>
    </div>
    <div class="grid4">
      <button class="small" data-act="live:invert" title="Select the heads on this layout that are not selected">Invert</button>
      <button class="small" data-act="live:odd" title="Keep 1st, 3rd, 5th… of the selection">Odd</button>
      <button class="small" data-act="live:even" title="Keep 2nd, 4th, 6th… of the selection">Even</button>
      <button class="small" data-act="live:reverse" title="Reverse selection order (affects fan and FX spread)">Reverse</button>
    </div>
    <button class="small" data-act="live:resend" title="Deselect all on MagicQ, then select exactly this list">Resend selection to MagicQ</button>
  </div>

  <div class="card">
    <h3>Programmer</h3>
    <div class="grid4">
      <button data-act="int:100">Full</button>
      <button data-act="int:50">50%</button>
      <button data-act="int:0">Out</button>
      <button data-act="locate" title="Locate selected heads">Locate</button>
    </div>
    <label class="muted">Intensity <span id="intensityVal">—</span><input type="range" id="intensity" min="0" max="100" step="1" value="0"></label>
    <div class="grid3">
      <button class="small" data-act="prev" title="Previous head (MagicQ)">◀ Prev</button>
      <button class="small" data-act="next" title="Next head (MagicQ)">Next ▶</button>
      <button class="small" data-act="mqall" title="MagicQ: all heads">All heads</button>
    </div>
    <button class="small danger" data-act="clear" title="Clear the MagicQ programmer">Clear programmer</button>
  </div>

  <div class="card">
    <h3>MagicQ group</h3>
    <div class="row"><input type="number" id="groupNo" min="1" value="1" style="width:80px"><button class="small" data-act="group">Select group</button></div>
  </div>

  <div class="card">
    <h3>Saved selections</h3>
    <div class="sets">${sets.length ? sets.map((s) => `<div class="set-row"><button class="small" data-act="set:recall:${s.id}" title="${s.heads.length} heads: ${s.heads.slice(0, 30).join(', ')}">${esc(s.name)} <span class="muted">(${s.heads.length})</span></button><button class="small icon" data-act="set:del:${s.id}" title="Delete">✕</button></div>`).join('') : '<p class="muted" style="margin:0">Save a selection to recall it with one tap, in the same order.</p>'}</div>
    <button class="small" data-act="set:save" ${n ? '' : 'disabled'}>Save current selection…</button>
  </div>

  <label class="check"><input type="checkbox" data-field="pref.sendLive" ${S.prefs.sendLive ? 'checked' : ''}> Send to MagicQ (untick to rehearse without the console)</label>
  <p class="muted" style="margin:0">${l.items.length} heads on “${esc(l.name)}”. Tap a truss to select everything hanging on it, in order.</p>`;
}

async function onRightClick(e) {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const [act, arg, arg2] = btn.dataset.act.split(':');
  const l = layout();

  // ---- operate actions
  if (act === 'live') {
    const onLayout = l.items.map((i) => i.headNo).sort((a, b) => a - b);
    if (arg === 'clear') live.clear();
    else if (arg === 'all') live.set(onLayout);
    else if (arg === 'invert') live.set(onLayout.filter((n) => !S.liveSel.includes(n)));
    else if (arg === 'odd') live.set(S.liveSel.filter((_, i) => i % 2 === 0));
    else if (arg === 'even') live.set(S.liveSel.filter((_, i) => i % 2 === 1));
    else if (arg === 'reverse') live.set([...S.liveSel].reverse());
    else if (arg === 'resend') live.set(S.liveSel);
    return;
  }
  if (act === 'int') { sendCommands(cmd.intensity(+arg)); const r = $('#intensity'); if (r) { r.value = arg; $('#intensityVal').textContent = arg + '%'; } return; }
  if (act === 'locate') return sendCommands(cmd.locate());
  if (act === 'clear') return sendCommands(cmd.clear());
  if (act === 'next') return sendCommands(cmd.nextHead());
  if (act === 'prev') return sendCommands(cmd.prevHead());
  if (act === 'mqall') return sendCommands(cmd.allHeads());
  if (act === 'group') return sendCommands(cmd.selectGroup(+$('#groupNo').value || 1));
  if (act === 'set') {
    if (arg === 'save') {
      const name = await ask('Name this selection:', `${l.name} ${S.liveSel.length} heads`, { okLabel: 'Save' });
      if (!name) return;
      mutate((p) => { (p.sets ||= []).push({ id: Date.now().toString(36), name, heads: [...S.liveSel] }); });
    } else if (arg === 'recall') {
      const s = S.project.sets.find((x) => x.id === arg2);
      if (s) live.set(s.heads.filter((n) => S.headsByNo.has(n)));
    } else if (arg === 'del') {
      mutate((p) => { p.sets = p.sets.filter((x) => x.id !== arg2); });
    }
    return;
  }

  if (act === 'colour') return mutate(() => { l.colour = arg; });

  // ---- edit actions
  const items = selectedItems();
  const num = (id, d) => { const v = parseFloat($('#' + id)?.value); return Number.isFinite(v) && v > 0 ? v : d; };
  switch (act) {
    case 'align': return mutate(() => arrange.align(items, arg));
    case 'dist': return mutate(() => arrange.distribute(items, arg));
    case 'row': return mutate(() => arrange.row(items, num('arrSpacing', 0.8)));
    case 'col': return mutate(() => arrange.row(items, num('arrSpacing', 0.8), true));
    case 'grid': return mutate(() => arrange.grid(items, Math.round(num('arrCols', 4)), num('arrSpacing', 0.8)));
    case 'arc': return mutate(() => arrange.arc(items, num('arrRadius', 4), Math.min(360, num('arrSweep', 120)), $('#arrFace')?.checked));
    case 'circle': return mutate(() => arrange.arc(items, num('arrRadius', 4), 360, $('#arrFace')?.checked));
    case 'rot': return mutate(() => arrange.rotate(items, +arg));
    case 'mirror': return mutate(() => arrange.mirror(items, arg));
    case 'reverse': return mutate(() => arrange.reverseOrder(items));
    case 'remove': return removeSelected();
    case 'hang': {
      const a = selectedAnns()[0];
      if (a) { S.editSel = new Set(itemsOnTruss(a, l).map((i) => 'h:' + i.headNo)); emit('selection'); }
      return;
    }
    case 'bg':
      if (arg === 'clear') return mutate(() => { l.background = null; });
      return pickImage().then((img) => {
        if (!img) return;
        const w = l.background?.w || 20;
        mutate(() => { l.background = { src: img.src, x: l.background?.x ?? -w / 2, y: l.background?.y ?? -w * (img.height / img.width) / 2, w, h: w * (img.height / img.width), aspect: img.height / img.width, opacity: l.background?.opacity ?? 0.5 }; });
      });
    case 'layout':
      if (arg === 'dup') {
        const copy = JSON.parse(JSON.stringify(l));
        copy.id = Math.random().toString(36).slice(2, 10);
        copy.name = l.name + ' copy';
        copy.colour = nextPageColour();
        mutate((p) => { p.layouts.push(copy); });
        S.layoutId = copy.id;
        emit('layout');
      } else if (arg === 'del') {
        if (S.project.layouts.length < 2) return toast('A show needs at least one layout');
        if (!(await confirmBox(`Delete layout “${l.name}”? Undo can bring it back.`, { okLabel: 'Delete layout', danger: true }))) return;
        mutate((p) => { p.layouts = p.layouts.filter((x) => x.id !== l.id); });
        S.layoutId = S.project.layouts[0].id;
        emit('layout');
      }
  }
}

export function removeSelected() {
  const l = layout();
  if (!S.editSel.size) return;
  mutate(() => {
    l.items = l.items.filter((i) => !S.editSel.has('h:' + i.headNo));
    l.annotations = l.annotations.filter((a) => !S.editSel.has('a:' + a.id));
  });
  S.editSel.clear();
  emit('selection');
}

function onRightChange(e) {
  const f = e.target.dataset.field;
  if (!f) return;
  const [scope, key] = f.split('.');
  const t = e.target;
  const value = t.type === 'checkbox' ? t.checked : t.type === 'number' || t.type === 'range' ? parseFloat(t.value) : t.value;
  if (t.type === 'number' && !Number.isFinite(value)) return;
  const l = layout();

  if (scope === 'pref') return setPref(key, value);
  if (scope === 'layout') {
    if ((key === 'fixtureSize' || key === 'gridSize') && !(value > 0)) return;
    return mutate(() => { l[key] = value; });
  }
  if (scope === 'bg' && l.background) {
    return mutate(() => {
      l.background[key] = value;
      if (key === 'w') l.background.h = value * (l.background.aspect || l.background.h / l.background.w);
    });
  }
  if (scope === 'item') {
    const items = selectedItems();
    if (key === 'symbol' && value === '__mixed') return;
    return mutate(() => {
      for (const it of items) {
        if (key === 'symbol') { if (value) it.symbol = value; else delete it.symbol; }
        else it[key] = value;
      }
    });
  }
  if (scope === 'ann') {
    const a = selectedAnns()[0];
    if (a) mutate(() => { a[key] = value; });
  }
}
