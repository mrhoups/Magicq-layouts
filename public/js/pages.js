// Operate-mode page rail: big, touch-friendly buttons for switching between layouts ("pages").
// Tap to switch. Long-press (or right-click) to rename, recolour, reorder or delete a page.

import { S, layout, mutate, emit, pageColour, makeLayout, setPref } from './state.js';
import { swatchesHTML } from './panels.js';
import { openDialog, ask, confirmBox, toast, esc } from './ui.js';

const LONG_PRESS_MS = 550;

export function initPageRail() {
  const rail = document.getElementById('pageRail');
  let pressTimer = null;
  let longPressed = false;

  const pageId = (e) => e.target.closest('[data-page]')?.dataset.page;

  rail.addEventListener('pointerdown', (e) => {
    const id = pageId(e);
    longPressed = false;
    if (!id || id === '__add') return;
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => {
      longPressed = true;
      navigator.vibrate?.(15);
      pageSettings(id);
    }, LONG_PRESS_MS);
  });
  const cancel = () => clearTimeout(pressTimer);
  rail.addEventListener('pointerup', cancel);
  rail.addEventListener('pointerleave', cancel);
  rail.addEventListener('pointercancel', cancel);
  rail.addEventListener('pointermove', (e) => { if (Math.abs(e.movementX) + Math.abs(e.movementY) > 6) cancel(); });

  rail.addEventListener('contextmenu', (e) => {
    const id = pageId(e);
    e.preventDefault();
    if (id && id !== '__add') { cancel(); pageSettings(id); }
  });

  rail.addEventListener('click', async (e) => {
    if (longPressed) { longPressed = false; return; }
    if (e.target.closest('[data-rail="patch"]')) {
      setPref('railShowsPatch', !S.prefs.railShowsPatch);
      document.body.classList.toggle('rail-patch', !!S.prefs.railShowsPatch);
      return;
    }
    const id = pageId(e);
    if (!id) return;
    if (id === '__add') return addPage();
    goToPage(id);
  });

  document.body.classList.toggle('rail-patch', !!S.prefs.railShowsPatch);
}

export function goToPage(id) {
  if (!S.project?.layouts.some((l) => l.id === id) || S.layoutId === id) return;
  S.layoutId = id;
  S.editSel.clear();
  emit('layout');
}

/** Step through pages (PageUp / PageDown). */
export function stepPage(delta) {
  const ls = S.project?.layouts || [];
  if (ls.length < 2) return;
  const i = ls.findIndex((l) => l.id === layout()?.id);
  goToPage(ls[(i + delta + ls.length) % ls.length].id);
}

async function addPage() {
  const name = await ask('Name the new page:', `Page ${S.project.layouts.length + 1}`, { okLabel: 'Add page', placeholder: 'e.g. FOH truss, Floor, LED wall' });
  if (!name) return;
  const nl = makeLayout(name, layout());
  mutate((p) => { p.layouts.push(nl); });
  S.layoutId = nl.id;
  emit('layout');
  toast(`Added “${name}”. Switch to Edit to place fixtures on it.`);
}

export function renderPageRail() {
  const rail = document.getElementById('pageRail');
  const p = S.project;
  if (!p) { rail.innerHTML = ''; return; }
  const liveSet = new Set(S.liveSel);
  const cur = layout();
  rail.innerHTML = `
    <div class="rail-head">Pages</div>
    <div class="rail-pages">
      ${p.layouts.map((l, i) => {
        const selected = l.items.reduce((n, it) => n + (liveSet.has(it.headNo) ? 1 : 0), 0);
        const c = pageColour(l);
        return `<button class="page-btn${l.id === cur?.id ? ' active' : ''}" data-page="${esc(l.id)}" style="--c:${c}" title="${esc(l.name)}: tap to open, long-press to edit">
          <span class="page-num">${i + 1}</span>
          <span class="page-name">${esc(l.name)}</span>
          <span class="page-meta">${l.items.length} fx${selected ? ` · <b>${selected} sel</b>` : ''}</span>
        </button>`;
      }).join('')}
      <button class="page-btn add" data-page="__add" title="Add a page">＋ Page</button>
    </div>
    <button class="rail-toggle" data-rail="patch" title="Show or hide the patch list">${S.prefs.railShowsPatch ? 'Hide patch' : 'Patch list'}</button>`;
}

function pageSettings(id) {
  const p = S.project;
  const l = p.layouts.find((x) => x.id === id);
  if (!l) return;
  let colour = pageColour(l);
  const idx = p.layouts.indexOf(l);
  const { el, close } = openDialog(`
    <div class="dlg">
      <div class="dlg-head"><h2>Page ${idx + 1}</h2><button class="icon" data-close>✕</button></div>
      <div class="dlg-body">
        <label style="display:flex;flex-direction:column;gap:6px"><span class="muted">Name</span><input id="pgName" value="${esc(l.name)}" autocomplete="off"></label>
        <div><div class="muted" style="margin-bottom:6px">Colour</div>${swatchesHTML(colour, 'pick')}</div>
        <div class="row">
          <button id="pgUp" ${idx === 0 ? 'disabled' : ''}>▲ Move up</button>
          <button id="pgDown" ${idx === p.layouts.length - 1 ? 'disabled' : ''}>▼ Move down</button>
          <span style="flex:1"></span>
          <button id="pgDel" class="danger" ${p.layouts.length < 2 ? 'disabled title="A show needs at least one page"' : ''}>Delete page</button>
        </div>
      </div>
      <div class="dlg-foot"><button data-close>Cancel</button><button class="primary" id="pgSave">Save</button></div>
    </div>`);
  el.style.width = 'min(480px, 94vw)';

  el.querySelector('.swatches').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    colour = b.dataset.act.split(':')[1];
    el.querySelectorAll('.swatch').forEach((s) => { const on = s === b; s.classList.toggle('on', on); s.setAttribute('aria-checked', on); });
  });
  const move = (d) => {
    mutate((proj) => {
      const i = proj.layouts.indexOf(l);
      const j = i + d;
      if (j < 0 || j >= proj.layouts.length) return false;
      [proj.layouts[i], proj.layouts[j]] = [proj.layouts[j], proj.layouts[i]];
    });
    close();
    pageSettings(id);
  };
  el.querySelector('#pgUp').addEventListener('click', () => move(-1));
  el.querySelector('#pgDown').addEventListener('click', () => move(1));
  el.querySelector('#pgDel').addEventListener('click', async () => {
    close();
    if (!(await confirmBox(`Delete page “${l.name}”? Undo can bring it back.`, { okLabel: 'Delete page', danger: true }))) return;
    mutate((proj) => { proj.layouts = proj.layouts.filter((x) => x.id !== id); });
    if (S.layoutId === id) S.layoutId = S.project.layouts[0].id;
    emit('layout');
  });
  const save = () => {
    const name = el.querySelector('#pgName').value.trim() || l.name;
    mutate(() => { l.name = name; l.colour = colour; });
    close();
  };
  el.querySelector('#pgSave').addEventListener('click', save);
  el.querySelector('#pgName').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
}
