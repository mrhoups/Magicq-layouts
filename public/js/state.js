// Client state: the open project, UI preferences, selections, undo history and autosave.

import { api } from './api.js';
import { buildTypeColours, inferSymbol, typeKey } from '/shared/fixtures.js';
import { cmd } from '/shared/commands.js';

const PREFS_KEY = 'mql.prefs';
const defaults = { labelMode: 'id', dmxFormat: 'dash', colorBy: 'type', showGrid: true, sendLive: true, unplacedOnly: false, logOpen: false };

export const S = {
  project: null,
  projects: [],
  layoutId: null,
  mode: 'edit',
  tool: 'select',
  editSel: new Set(), // 'h:<headNo>' or 'a:<annotationId>'
  patchSel: new Set(), // headNos selected in the patch list
  liveSel: [], // headNos selected on MagicQ, in selection order
  prefs: { ...defaults, ...safeJSON(localStorage.getItem(PREFS_KEY)) },
  settings: null,
  info: null,
  log: [],
  // derived
  headsByNo: new Map(),
  typeColours: new Map(),
};

function safeJSON(s) { try { return JSON.parse(s) || {}; } catch { return {}; } }

// ---- Events -----------------------------------------------------------------------------------
const listeners = new Set();
export const on = (fn) => listeners.add(fn);
export function emit(what = 'all') { for (const fn of listeners) fn(what); }

export function setPref(key, value) {
  S.prefs[key] = value;
  localStorage.setItem(PREFS_KEY, JSON.stringify(S.prefs));
  emit('prefs');
}

// ---- Derived data -----------------------------------------------------------------------------
export function reindex() {
  const p = S.project;
  S.headsByNo = new Map();
  for (const h of p?.patch || []) if (!S.headsByNo.has(h.headNo)) S.headsByNo.set(h.headNo, h);
  S.typeColours = buildTypeColours(p?.patch || []);
}

export const layout = () => S.project?.layouts.find((l) => l.id === S.layoutId) || S.project?.layouts[0] || null;
export const head = (no) => S.headsByNo.get(no);
export const symbolFor = (item, h) => item.symbol || h?.symbol || inferSymbol(h);
export const typeColour = (h) => S.typeColours.get(typeKey(h)) || '#8b93a5';

export function placedSet(l = layout()) {
  return new Set((l?.items || []).map((i) => i.headNo));
}

// ---- Mutations, undo, autosave --------------------------------------------------------------
const undoStack = [];
const redoStack = [];
const snapshot = () => JSON.stringify({ patch: S.project.patch, layouts: S.project.layouts, sets: S.project.sets });

function restore(json) {
  const s = JSON.parse(json);
  Object.assign(S.project, s);
  reindex();
  pruneSelection();
  scheduleSave();
  emit('all');
}

/** Run a mutation with an undo point. `fn` may return false to cancel. */
export function mutate(fn, { undo = true, what = 'all' } = {}) {
  if (!S.project) return;
  const before = undo ? snapshot() : null;
  if (fn(S.project) === false) return;
  if (undo) {
    undoStack.push(before);
    if (undoStack.length > 150) undoStack.shift();
    redoStack.length = 0;
  }
  scheduleSave();
  emit(what);
}

/** Take an undo point now and mutate later without one (e.g. at the start of a drag). */
export function beginGesture() {
  if (!S.project) return;
  undoStack.push(snapshot());
  if (undoStack.length > 150) undoStack.shift();
  redoStack.length = 0;
}

export function undo() {
  if (!undoStack.length) return;
  redoStack.push(snapshot());
  restore(undoStack.pop());
}
export function redo() {
  if (!redoStack.length) return;
  undoStack.push(snapshot());
  restore(redoStack.pop());
}
export const canUndo = () => undoStack.length > 0;
export const canRedo = () => redoStack.length > 0;
export function clearHistory() { undoStack.length = 0; redoStack.length = 0; }

let saveTimer = null;
let saving = Promise.resolve();
export function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 600);
}
export async function saveNow() {
  clearTimeout(saveTimer);
  if (!S.project) return;
  const p = S.project;
  saving = saving.then(() => api.saveProject(p.id, p)).then((r) => { p.updatedAt = r.updatedAt; })
    .catch((err) => emit({ error: `Autosave failed: ${err.message}` }));
  return saving;
}
window.addEventListener('beforeunload', () => { if (saveTimer) saveNow(); });

function pruneSelection() {
  const l = layout();
  const placed = placedSet(l);
  const annIds = new Set((l?.annotations || []).map((a) => a.id));
  for (const k of [...S.editSel]) {
    if (k.startsWith('h:') ? !placed.has(+k.slice(2)) : !annIds.has(k.slice(2))) S.editSel.delete(k);
  }
}
export { pruneSelection };

// ---- MagicQ live selection -------------------------------------------------------------------
export async function sendCommands(commands) {
  if (!commands.length) return;
  if (!S.prefs.sendLive) {
    log({ level: 'dry', text: commands.join(''), note: 'live send paused', at: Date.now() });
    return;
  }
  try { await api.send(commands); }
  catch (err) { emit({ error: err.message }); }
}

export function log(entry) {
  S.log.push(entry);
  if (S.log.length > 300) S.log.shift();
  emit('log');
}

export const live = {
  toggle(no) {
    const i = S.liveSel.indexOf(no);
    if (i >= 0) { S.liveSel.splice(i, 1); sendCommands(cmd.deselect([no])); }
    else { S.liveSel.push(no); sendCommands(cmd.select([no])); }
    emit('live');
  },
  add(nos) {
    const fresh = nos.filter((n) => !S.liveSel.includes(n));
    if (!fresh.length) return;
    S.liveSel.push(...fresh);
    sendCommands(cmd.select(fresh));
    emit('live');
  },
  remove(nos) {
    const gone = nos.filter((n) => S.liveSel.includes(n));
    if (!gone.length) return;
    S.liveSel = S.liveSel.filter((n) => !gone.includes(n));
    sendCommands(cmd.deselect(gone));
    emit('live');
  },
  /** Replace MagicQ's selection with exactly `nos` (deselect all first). */
  set(nos) {
    S.liveSel = [...new Set(nos)];
    sendCommands(S.liveSel.length ? cmd.reselect(S.liveSel) : cmd.deselectAll());
    emit('live');
  },
  clear() {
    S.liveSel = [];
    sendCommands(cmd.deselectAll());
    emit('live');
  },
};

// ---- Layout pages (colour-coded) -------------------------------------------------------------
export const PAGE_COLOURS = ['#3fa7ff', '#ffd60a', '#f72585', '#06d6a0', '#ff9f1c', '#b388ff', '#ef476f', '#90e0ef', '#a7c957', '#ffffff'];

/** A page's colour, falling back to the palette by position for older shows. */
export function pageColour(l) {
  if (l?.colour) return l.colour;
  const i = Math.max(0, S.project?.layouts.indexOf(l) ?? 0);
  return PAGE_COLOURS[i % PAGE_COLOURS.length];
}

/** The first palette colour not used by another page. */
export function nextPageColour() {
  const used = new Set((S.project?.layouts || []).map(pageColour));
  return PAGE_COLOURS.find((c) => !used.has(c)) || PAGE_COLOURS[(S.project?.layouts.length || 0) % PAGE_COLOURS.length];
}

export function makeLayout(name, base = {}) {
  return {
    id: Math.random().toString(36).slice(2, 10),
    name,
    colour: nextPageColour(),
    items: [],
    annotations: [],
    fixtureSize: base.fixtureSize || 0.5,
    gridSize: base.gridSize || 0.5,
    snap: true,
    height: 6,
    background: null,
  };
}
