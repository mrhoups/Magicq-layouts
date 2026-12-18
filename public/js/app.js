// App entry: boot, top bar, layout tabs, keyboard shortcuts, live events and the command log.

import { S, on, emit, layout, reindex, mutate, undo, redo, canUndo, canRedo, clearHistory, setPref, live, saveNow, log, pruneSelection, makeLayout, pageColour } from './state.js';
import { api } from './api.js';
import { initCanvas, render, renderFixtures, renderAnnotations, showLayout, fit, zoomBy } from './canvas.js';
import { initLeftPanel, initRightPanel, renderPatchList, renderIssues, renderLegend, renderRightPanel, removeSelected } from './panels.js';
import { importFromFile, importDialog, settingsDialog, exportDialog, patchFileChanged } from './dialogs.js';
import { initPageRail, renderPageRail, stepPage } from './pages.js';
import { toast, menu, pickFile, readText, esc, ask, confirmBox } from './ui.js';

const $ = (s) => document.querySelector(s);
const LABELS = ['id', 'dmx', 'both', 'name', 'type'];
const LAST_KEY = 'mql.lastProject';

// ---- Rendering dispatcher --------------------------------------------------------------------
on((what) => {
  if (what && typeof what === 'object') { if (what.error) toast(what.error, 'err'); return; }
  switch (what) {
    case 'log': return renderLog();
    case 'moving': return;
    case 'selection':
      renderFixtures(); renderAnnotations(); renderPatchList(); renderRightPanel();
      return;
    case 'live':
      renderFixtures(); renderPatchList(); renderRightPanel(); renderPageRail();
      return;
    case 'prefs': case 'settings':
      render(); renderPatchList(); renderLegend(); renderTopbar(); renderRightPanel();
      return;
    case 'mode':
      document.body.dataset.mode = S.mode;
      render(); renderPatchList(); renderLegend(); renderTopbar(); renderRightPanel(); renderPageRail();
      requestAnimationFrame(() => showLayout()); // the stage changes width when the rail appears
      return;
    case 'layout': case 'project': case 'import':
      reindex(); pruneSelection();
      renderTopbar(); showLayout(); renderPatchList(); renderIssues(); renderLegend(); renderRightPanel(); renderEmpty(); renderPageRail();
      if (what !== 'layout') fit();
      return;
    default: // 'all'
      reindex(); pruneSelection();
      render(); renderTopbar(); renderPatchList(); renderIssues(); renderLegend(); renderRightPanel(); renderEmpty(); renderPageRail();
  }
});

function renderTopbar() {
  const p = S.project;
  // Projects
  const sel = $('#projectSelect');
  const list = S.projects.some((x) => x.id === p?.id) ? S.projects : p ? [{ id: p.id, name: p.name }, ...S.projects] : S.projects;
  sel.innerHTML = list.map((x) => `<option value="${esc(x.id)}" ${x.id === p?.id ? 'selected' : ''}>${esc(x.id === p?.id ? p.name : x.name)}</option>`).join('') + '<option value="__new">＋ New show…</option>';
  // Layout tabs
  const tabs = $('#layoutTabs');
  const cur = layout();
  tabs.innerHTML = (p?.layouts || []).map((l) => `<button data-layout="${esc(l.id)}" class="${l.id === cur?.id ? 'active' : ''}" title="Double-click to rename"><i class="tab-dot" style="background:${pageColour(l)}"></i>${esc(l.name)}</button>`).join('') +
    '<button class="add" data-layout="__add" title="New layout">＋</button>';
  // Segments
  document.querySelectorAll('#labelModes button').forEach((b) => b.classList.toggle('active', b.dataset.label === S.prefs.labelMode));
  document.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('active', b.dataset.mode === S.mode));
  document.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === S.tool));
  $('#btnUndo').disabled = !canUndo();
  $('#btnRedo').disabled = !canRedo();
  // Connection chip
  const mq = S.settings?.magicq;
  const chip = $('#connChip');
  const liveOn = mq?.enabled && mq?.host;
  chip.classList.toggle('on', !!liveOn && S.prefs.sendLive);
  chip.textContent = liveOn ? `MagicQ ${mq.host} · ${({ crep: 'CREP', 'crep-noheader': 'CREP raw', osc: 'OSC' })[mq.protocol] || mq.protocol}${S.prefs.sendLive ? '' : ' (paused)'}` : 'Preview only';
  // Hint
  $('#hint').textContent = S.mode === 'operate'
    ? 'Tap fixtures to select on MagicQ · drag a box to add (order follows drag direction) · Alt-drag removes · tap a truss for its heads'
    : { select: 'Drag from the patch list · drag to move · Shift adds · Alt disables snap · Space-drag pans', truss: 'Drag to draw a truss or pipe', rect: 'Drag to draw an area', text: 'Click to place text' }[S.tool];
}

function renderEmpty() {
  const l = layout();
  $('#emptyState').hidden = !(S.project && !S.project.patch.length && !l?.items.length);
}

function renderLog() {
  const fmt = (e) => `<li class="lv-${e.level}">${new Date(e.at || Date.now()).toLocaleTimeString()} ${e.level === 'sent' ? '→' : e.level === 'dry' ? '○' : e.level === 'error' ? '✕' : '·'} ${esc(e.text)}${e.note ? ` <span class="muted">${esc(e.note)}</span>` : ''}</li>`;
  const last = S.log[S.log.length - 1];
  $('#logLast').innerHTML = last ? fmt(last).replace(/^<li/, '<span').replace(/<\/li>$/, '</span>') : '<span class="muted">No commands sent yet</span>';
  const list = $('#logList');
  list.innerHTML = S.log.slice(-200).map(fmt).join('');
  list.scrollTop = list.scrollHeight;
  if (last?.level === 'error') {
    $('#connChip').classList.add('err');
    setTimeout(() => $('#connChip').classList.remove('err'), 4000);
  }
}

// ---- Projects -------------------------------------------------------------------------------
async function refreshProjects() { S.projects = await api.listProjects(); }

async function openProject(id) {
  await saveNow();
  const p = await api.getProject(id);
  p.patch ||= []; p.layouts ||= []; p.sets ||= [];
  for (const l of p.layouts) { l.items ||= []; l.annotations ||= []; l.fixtureSize ||= 0.5; l.gridSize ||= 0.5; }
  S.project = p;
  if (!p.layouts.length) p.layouts.push(makeLayout('Stage plot'));
  S.layoutId = p.layouts[0].id;
  S.editSel.clear(); S.patchSel.clear();
  clearHistory();
  localStorage.setItem(LAST_KEY, id);
  emit('project');
}

async function newProject(data = {}) {
  const name = data.name || await ask('Name of the new show:', 'New show', { okLabel: 'Create' });
  if (!name) { renderTopbar(); return; }
  const p = await api.createProject({ ...data, name });
  await refreshProjects();
  await openProject(p.id);
}

function projectMenu(anchor) {
  menu(anchor, [
    { label: 'New show…', action: () => newProject() },
    { label: 'Rename show…', action: async () => {
      const name = await ask('Show name:', S.project.name, { okLabel: 'Rename' });
      if (!name) return;
      mutate((p) => { p.name = name; });
      await saveNow(); await refreshProjects(); renderTopbar();
    } },
    { label: 'Import patch CSV…', action: importFromFile },
    { label: 'Restore show from backup (.json)…', action: async () => {
      const f = await pickFile('.json,application/json');
      if (!f) return;
      try {
        const data = JSON.parse(await readText(f));
        if (!Array.isArray(data.patch) || !Array.isArray(data.layouts)) throw new Error('Not a MagicQ Layouts backup');
        await newProject({ name: (data.name || 'Restored show') + ' (restored)', patch: data.patch, layouts: data.layouts, sets: data.sets });
      } catch (err) { toast(err.message, 'err'); }
    } },
    '-',
    { label: 'Delete this show…', danger: true, action: async () => {
      if (!(await confirmBox(`Delete “${S.project.name}” and all its layouts? This cannot be undone.`, { okLabel: 'Delete show', danger: true }))) return;
      await api.deleteProject(S.project.id);
      S.project = null;
      await refreshProjects();
      if (S.projects.length) await openProject(S.projects[0].id);
      else await newProject({ name: 'Untitled show' });
    } },
  ]);
}

// ---- Top bar wiring ---------------------------------------------------------------------------
function wireTopbar() {
  $('#projectSelect').addEventListener('change', (e) => {
    if (e.target.value === '__new') newProject();
    else openProject(e.target.value).catch((err) => toast(err.message, 'err'));
  });
  $('#btnProjectMenu').addEventListener('click', (e) => projectMenu(e.currentTarget));

  const tabs = $('#layoutTabs');
  tabs.addEventListener('click', async (e) => {
    const id = e.target.closest('[data-layout]')?.dataset.layout;
    if (!id) return;
    if (id === '__add') {
      const name = await ask('Layout name (e.g. "FOH truss", "Floor", "LED wall"):', `Layout ${S.project.layouts.length + 1}`, { okLabel: 'Add layout' });
      if (!name) return;
      const cur = layout();
      const nl = makeLayout(name, cur);
      mutate((p) => { p.layouts.push(nl); });
      S.layoutId = nl.id;
    } else S.layoutId = id;
    S.editSel.clear();
    emit('layout');
  });
  tabs.addEventListener('dblclick', async (e) => {
    const id = e.target.closest('[data-layout]')?.dataset.layout;
    const l = S.project.layouts.find((x) => x.id === id);
    if (!l) return;
    const name = await ask('Rename layout:', l.name, { okLabel: 'Rename' });
    if (name) mutate(() => { l.name = name; });
  });

  $('#labelModes').addEventListener('click', (e) => { const m = e.target.dataset.label; if (m) setPref('labelMode', m); });
  document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  document.querySelectorAll('[data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
  $('#connChip').addEventListener('click', settingsDialog);
  $('#btnSettings').addEventListener('click', settingsDialog);
  $('#btnExport').addEventListener('click', exportDialog);
  $('#btnImport').addEventListener('click', importFromFile);
  $('#btnFit').addEventListener('click', fit);
  $('#btnZoomIn').addEventListener('click', () => zoomBy(1.25));
  $('#btnZoomOut').addEventListener('click', () => zoomBy(0.8));
  $('#btnUndo').addEventListener('click', undo);
  $('#btnRedo').addEventListener('click', redo);
  $('#logToggle').addEventListener('click', () => { const open = !$('#logbar').classList.contains('open'); $('#logbar').classList.toggle('open', open); setPref('logOpen', open); });
  $('#logbar').classList.toggle('open', !!S.prefs.logOpen);
  $('#emptyState').addEventListener('click', async (e) => {
    const act = e.target.dataset.action;
    if (act === 'import') importFromFile();
    if (act === 'demo') importDialog(await (await fetch('demo/demo-patch.csv')).text(), 'Demo rig.csv');
  });
}

function setMode(m) {
  if (S.mode === m) return;
  S.mode = m;
  S.tool = 'select';
  emit('mode');
}
function setTool(t) { S.tool = t; renderTopbar(); }

// ---- Keyboard ---------------------------------------------------------------------------------
function wireKeyboard() {
  window.addEventListener('keydown', (e) => {
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || document.querySelector('dialog[open]')) return;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (mod && k === 'y') { e.preventDefault(); redo(); return; }
    if (mod && k === 's') { e.preventDefault(); saveNow().then(() => toast('Saved', 'ok')); return; }
    if (mod && k === 'a') { e.preventDefault(); selectAll(); return; }
    if (mod) return;
    switch (k) {
      case 'e': return setMode('edit');
      case 'o': return setMode('operate');
      case 'l': return setPref('labelMode', LABELS[(LABELS.indexOf(S.prefs.labelMode) + 1) % LABELS.length]);
      case 'f': return fit();
      case '=': case '+': return zoomBy(1.25);
      case '-': case '_': return zoomBy(0.8);
      case 'pageup': e.preventDefault(); return stepPage(-1);
      case 'pagedown': e.preventDefault(); return stepPage(1);
    }
    if (S.mode !== 'edit') return;
    switch (k) {
      case 'v': return setTool('select');
      case 't': return setTool('truss');
      case 'r': return setTool('rect');
      case 'x': return setTool('text');
      case 'escape': S.editSel.clear(); setTool('select'); emit('selection'); return;
      case 'delete': case 'backspace': e.preventDefault(); return removeSelected();
      case '[': case ']': return rotateSel(k === ']' ? 15 : -15);
      case 'arrowleft': case 'arrowright': case 'arrowup': case 'arrowdown': {
        e.preventDefault();
        const step = e.altKey ? 0.05 : e.shiftKey ? (layout().gridSize || 0.5) * 4 : (layout().gridSize || 0.5);
        const dx = k === 'arrowleft' ? -step : k === 'arrowright' ? step : 0;
        const dy = k === 'arrowup' ? -step : k === 'arrowdown' ? step : 0;
        return nudge(dx, dy);
      }
    }
  });
}

function selectAll() {
  const l = layout();
  if (!l) return;
  if (S.mode === 'operate') live.set(l.items.map((i) => i.headNo).sort((a, b) => a - b));
  else { S.editSel = new Set([...l.items.map((i) => 'h:' + i.headNo), ...l.annotations.map((a) => 'a:' + a.id)]); emit('selection'); }
}

// Actions the desktop app's native menus call (see desktop/main.js).
window.mql = {
  action(name) {
    if (document.querySelector('dialog[open]') && !['refreshInfo'].includes(name)) return;
    switch (name) {
      case 'newShow': return newProject();
      case 'import': return importFromFile();
      case 'export': return exportDialog();
      case 'settings': return settingsDialog();
      case 'undo': return undo();
      case 'redo': return redo();
      case 'selectAll': return selectAll();
      case 'fit': return fit();
      case 'modeEdit': return setMode('edit');
      case 'modeOperate': return setMode('operate');
      case 'refreshInfo': return api.info().then((i) => { S.info = i; emit('settings'); }).catch(() => {});
    }
  },
};

function nudge(dx, dy) {
  const l = layout();
  if (!S.editSel.size) return;
  const r = (v) => Math.round(v * 1000) / 1000;
  mutate(() => {
    for (const it of l.items) if (S.editSel.has('h:' + it.headNo)) { it.x = r(it.x + dx); it.y = r(it.y + dy); }
    for (const a of l.annotations) {
      if (!S.editSel.has('a:' + a.id)) continue;
      if (a.kind === 'truss') { a.x1 = r(a.x1 + dx); a.x2 = r(a.x2 + dx); a.y1 = r(a.y1 + dy); a.y2 = r(a.y2 + dy); }
      else { a.x = r(a.x + dx); a.y = r(a.y + dy); }
    }
  });
}

function rotateSel(delta) {
  const l = layout();
  mutate(() => { for (const it of l.items) if (S.editSel.has('h:' + it.headNo)) it.rot = (((it.rot || 0) + delta) % 360 + 360) % 360; });
}

// ---- Boot -----------------------------------------------------------------------------------------
async function boot() {
  initCanvas($('#plot'));
  initLeftPanel();
  initRightPanel();
  initPageRail();
  wireTopbar();
  wireKeyboard();
  document.body.dataset.mode = S.mode;

  try {
    [S.info, S.settings] = await Promise.all([api.info(), api.getSettings()]);
    await refreshProjects();
    const last = localStorage.getItem(LAST_KEY);
    const id = S.projects.find((p) => p.id === last)?.id || S.projects[0]?.id;
    if (id) await openProject(id);
    else await newProject({ name: 'Untitled show' });
  } catch (err) {
    toast(`Could not reach the MagicQ Layouts server: ${err.message}`, 'err');
    return;
  }

  api.events({
    log: (entry) => log(entry),
    patchfile: () => { toast('The watched patch file changed. Review the re-sync.'); patchFileChanged(); },
  });
  renderLog();
}

boot();
