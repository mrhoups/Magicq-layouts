// Import, settings and export dialogs.

import { S, layout, mutate, emit, reindex, setPref, nextPageColour, PAGE_COLOURS } from './state.js';
import { api } from './api.js';
import { parsePatchCSV, diffPatch, FIELDS, DMX_FORMATS, formatDmx } from '/shared/patch.js';
import { buildGrid, gridToCSV, buildVisCSV, buildPatchListCSV } from '/shared/exporters.js';
import { cmd } from '/shared/commands.js';
import { exportSVG } from './canvas.js';
import { openDialog, toast, download, slug, esc, pickFile, readText } from './ui.js';

const SOURCE_LABEL = { magicq: 'MagicQ / generic head list', wysiwyg: 'WYSIWYG', vectorworks: 'Vectorworks', depence: 'Depence' };

// ===== Import =================================================================================
export async function importFromFile() {
  const file = await pickFile('.csv,text/csv,text/plain');
  if (!file) return;
  importDialog(await readText(file), file.name);
}

export function importDialog(text, filename = 'patch.csv') {
  let parsed = parsePatchCSV(text);
  const headers = parsed.headers;
  const hasProject = !!S.project?.patch.length;

  const { el, close } = openDialog(`
    <div class="dlg">
      <div class="dlg-head"><h2>Import patch: ${esc(filename)}</h2><button class="icon" data-close>✕</button></div>
      <div class="dlg-body">
        <div class="note" id="impSummary"></div>
        <details ${Object.keys(parsed.mapping).length < 3 ? 'open' : ''}>
          <summary class="muted" style="cursor:pointer">Column mapping (detected automatically, change if needed)</summary>
          <div class="map-grid" style="margin-top:8px">
            ${Object.entries(FIELDS).map(([k, f]) => `<label>${f.label}<select data-map="${k}">
              <option value="">(none)</option>
              ${headers.map((h, i) => `<option value="${i}" ${parsed.mapping[k] === i ? 'selected' : ''}>${esc(h)}</option>`).join('')}
            </select></label>`).join('')}
          </div>
        </details>
        <div id="impPreview" style="overflow:auto"></div>
        <div id="impWarn"></div>
        <div id="impOptions"></div>
      </div>
      <div class="dlg-foot"><button data-close>Cancel</button><button class="primary" id="impGo">Import</button></div>
    </div>`, { wide: true });

  const refresh = () => {
    const heads = parsed.heads;
    const withPos = heads.filter((h) => h.pos).length;
    const diff = hasProject ? diffPatch(S.project.patch, heads) : null;
    el.querySelector('#impSummary').innerHTML =
      `<b>${heads.length}</b> heads found · source: <b>${SOURCE_LABEL[parsed.source]}</b> · delimiter “${parsed.delimiter}”` +
      (withPos ? ` · <b>${withPos}</b> with XYZ positions` : '') +
      (diff ? `<br>Compared with the current patch: <span class="ok">+${diff.added.length} new</span>, <span class="warn">${diff.changed.length} changed</span>, <span class="err">−${diff.removed.length} removed</span>. Layout positions are kept for heads that still exist.` : '');
    el.querySelector('#impPreview').innerHTML = `<table class="preview"><thead><tr><th>Head</th><th>Name</th><th>Manufacturer</th><th>Type</th><th>Mode</th><th>DMX</th><th>Chans</th><th>Gel</th><th>XYZ</th></tr></thead><tbody>
      ${heads.slice(0, 12).map((h) => `<tr><td>${h.headNo}</td><td>${esc(h.name)}</td><td>${esc(h.manufacturer)}</td><td>${esc(h.type)}</td><td>${esc(h.mode)}</td><td>${formatDmx(h, S.prefs.dmxFormat)}</td><td>${h.chans ?? ''}</td><td>${esc(h.gel)}</td><td>${h.pos ? `${h.pos.x.toFixed(1)}, ${h.pos.y.toFixed(1)}, ${h.pos.z.toFixed(1)}` : ''}</td></tr>`).join('')}
      ${heads.length > 12 ? `<tr><td colspan="9" class="muted">…and ${heads.length - 12} more</td></tr>` : ''}
    </tbody></table>`;
    el.querySelector('#impWarn').innerHTML = parsed.warnings.slice(0, 8).map((w) => `<div class="warn">⚠ ${esc(w)}</div>`).join('') +
      (parsed.warnings.length > 8 ? `<div class="warn">…and ${parsed.warnings.length - 8} more warnings</div>` : '');
    el.querySelector('#impOptions').innerHTML = `
      ${withPos ? `<label class="check"><input type="checkbox" id="optFromPos" ${!hasProject ? 'checked' : ''}> Create a new layout from the XYZ positions (top-down plan view)</label>
      <label class="check" style="margin-left:22px"><input type="checkbox" id="optFlip"> Flip front/back (if the plan comes out upside down)</label>` : ''}
      ${diff?.removed.length ? `<label class="check"><input type="checkbox" id="optPrune"> Remove the ${diff.removed.length} deleted head(s) from all layouts (otherwise they stay, marked red)</label>` : ''}`;
    el.querySelector('#impGo').disabled = !heads.length;
  };

  el.addEventListener('change', (e) => {
    const sel = e.target.closest('[data-map]');
    if (!sel) return;
    const mapping = {};
    el.querySelectorAll('[data-map]').forEach((s) => { if (s.value !== '') mapping[s.dataset.map] = +s.value; });
    parsed = parsePatchCSV(text, mapping);
    refresh();
  });

  el.querySelector('#impGo').addEventListener('click', () => {
    const fromPos = el.querySelector('#optFromPos')?.checked;
    const flip = el.querySelector('#optFlip')?.checked;
    const prune = el.querySelector('#optPrune')?.checked;
    const heads = parsed.heads;
    mutate((p) => {
      p.patch = heads;
      if (!p.name || p.name === 'Untitled show') p.name = filename.replace(/\.[^.]+$/, '');
      if (prune) {
        const keep = new Set(heads.map((h) => h.headNo));
        for (const l of p.layouts) l.items = l.items.filter((i) => keep.has(i.headNo));
      }
      if (fromPos) {
        const items = heads.filter((h) => h.pos).map((h) => ({ headNo: h.headNo, x: Math.round(h.pos.x * 100) / 100, y: Math.round((flip ? h.pos.z : -h.pos.z) * 100) / 100, rot: 0 }));
        const ys = heads.filter((h) => h.pos).map((h) => h.pos.y);
        const id = Math.random().toString(36).slice(2, 10);
        p.layouts.push({ id, name: 'Plan from XYZ', colour: nextPageColour(), items, annotations: [], fixtureSize: 0.5, gridSize: 0.25, snap: false, height: ys.length ? Math.round((ys.reduce((a, b) => a + b, 0) / ys.length) * 10) / 10 : 6, background: null });
        // Replace an empty starter layout.
        p.layouts = p.layouts.filter((l) => l.id === id || l.items.length || l.annotations.length || l.background);
        if (p.layouts.length === 1) p.layouts[0].colour = PAGE_COLOURS[0];
        S.layoutId = id;
      }
    });
    reindex();
    emit('import');
    close();
    toast(`Imported ${heads.length} heads`, 'ok');
  });

  refresh();
}

// ===== Settings ===============================================================================
export function settingsDialog() {
  const s = S.settings || { magicq: {} };
  const mq = s.magicq;
  const urls = (S.info?.addresses || []).map((a) => `http://${a}:${S.info.port}`);
  const { el, close } = openDialog(`
    <div class="dlg">
      <div class="dlg-head"><h2>Settings</h2><button class="icon" data-close>✕</button></div>
      <div class="dlg-body">
        <h2>MagicQ connection</h2>
        <label class="field"><span>Send to MagicQ</span><label class="check"><input type="checkbox" id="sEnabled" ${mq.enabled ? 'checked' : ''}> Enabled (off = preview only, commands are just logged)</label></label>
        <label class="field"><span>Console / PC IP address</span><input id="sHost" placeholder="e.g. 192.168.1.50 or 255.255.255.255" value="${esc(mq.host || '')}"></label>
        <label class="field"><span>Protocol</span><select id="sProto">
          <option value="crep" ${mq.protocol === 'crep' ? 'selected' : ''}>ChamSys Remote Ethernet (CREP header)</option>
          <option value="crep-noheader" ${mq.protocol === 'crep-noheader' ? 'selected' : ''}>ChamSys Remote Ethernet (no header)</option>
          <option value="osc" ${mq.protocol === 'osc' ? 'selected' : ''}>OSC (/rpc)</option>
        </select></label>
        <label class="field"><span>UDP port</span><input id="sPort" type="number" min="1" max="65535" value="${mq.port || 6553}"></label>
        <div class="note" id="sHelp"></div>
        <div class="row"><button id="sTest">Test: send “Deselect all” (3H)</button><span id="sTestRes" class="muted"></span></div>

        <h2>Display</h2>
        <label class="field"><span>DMX address format</span><select id="sDmx">${Object.entries(DMX_FORMATS).map(([k, f]) => `<option value="${k}" ${S.prefs.dmxFormat === k ? 'selected' : ''}>${f.label}</option>`).join('')}</select></label>
        <label class="field"><span>Colour fixtures by</span><select id="sColour">
          <option value="type" ${S.prefs.colorBy === 'type' ? 'selected' : ''}>Fixture type</option>
          <option value="universe" ${S.prefs.colorBy === 'universe' ? 'selected' : ''}>DMX universe</option>
          <option value="none" ${S.prefs.colorBy === 'none' ? 'selected' : ''}>Plain</option>
        </select></label>

        <h2>MagicQ on this computer (optional)</h2>
        <label class="field"><span>MagicQ show folder</span><input id="sShow" placeholder="/Users/you/Documents/MagicQ Files/show" value="${esc(s.showFolder || '')}"></label>
        <small class="muted">Lets Export write <code>gridN.csv</code> straight into MagicQ's show folder and load it into the Outputs plan view.</small>
        <label class="field"><span>Watch patch CSV</span><input id="sWatch" placeholder="/path/to/show/patch-export.csv" value="${esc(s.watchPatchFile || '')}"></label>
        <small class="muted">When this file changes (re-export from MagicQ), you'll be offered a re-sync. Heads keep their layout positions.</small>

        <h2>Tablets and other computers</h2>
        ${S.info?.canChangeSharing !== false ? `<label class="field"><span>Share on network</span><label class="check"><input type="checkbox" id="sShare" ${S.info?.shared ? 'checked' : ''}> Let tablets on this network open MagicQ Layouts</label></label>
        <small class="muted">Anyone on the network can then open the app and send selection commands to MagicQ. Keep it off on untrusted networks.</small>` : ''}
        ${urls.length ? `<div class="note">${urls.map((u) => `<b>${esc(u)}</b>`).join('<br>')}<br>Open this on a tablet on the same network. Add it to the home screen for a full-screen app.</div>` : ''}
      </div>
      <div class="dlg-foot"><button data-close>Cancel</button><button class="primary" id="sSave">Save</button></div>
    </div>`);

  const help = {
    crep: 'In MagicQ: <b>Setup → View Settings → Network → Ethernet Remote Protocol = “ChamSys Rem rx”</b> (or “tx + rx”). Default port 6553.',
    'crep-noheader': 'In MagicQ: <b>Setup → View Settings → Network → Ethernet Remote Protocol = “ChamSys Rem (rx no header)”</b>. Default port 6553.',
    osc: 'In MagicQ: <b>Setup → View Settings → Network → OSC mode = Rx (or Tx and Rx)</b> and set the OSC receive port (8000 is typical).',
  };
  const proto = el.querySelector('#sProto');
  const port = el.querySelector('#sPort');
  const showHelp = () => {
    el.querySelector('#sHelp').innerHTML = help[proto.value] + '<br>MagicQ PC/Mac must be unlocked by a Wing or Interface for remote commands and OSC. Remote control does not work in net session mode.';
  };
  proto.addEventListener('change', () => {
    port.value = S.info?.defaultPorts?.[proto.value] || (proto.value === 'osc' ? 8000 : 6553);
    showHelp();
  });
  showHelp();

  const collect = () => ({
    magicq: { enabled: el.querySelector('#sEnabled').checked, host: el.querySelector('#sHost').value.trim(), protocol: proto.value, port: +port.value },
    showFolder: el.querySelector('#sShow').value.trim(),
    watchPatchFile: el.querySelector('#sWatch').value.trim(),
    ...(el.querySelector('#sShare') ? { shareOnNetwork: el.querySelector('#sShare').checked } : {}),
  });
  const save = async () => {
    S.settings = await api.saveSettings(collect());
    setPref('dmxFormat', el.querySelector('#sDmx').value);
    setPref('colorBy', el.querySelector('#sColour').value);
    // The server may re-bind when sharing changes; give it a moment, then refresh the URLs.
    for (let i = 0; i < 10; i++) {
      try { await new Promise((r) => setTimeout(r, i ? 300 : 150)); S.info = await api.info(); break; } catch { /* re-binding */ }
    }
    emit('settings');
  };

  el.querySelector('#sTest').addEventListener('click', async () => {
    const res = el.querySelector('#sTestRes');
    try {
      await save();
      const r = await api.send(cmd.deselectAll());
      res.innerHTML = r.sent ? `<span class="ok">Sent ${esc(r.packet)}. Check MagicQ's selection cleared.</span>` : '<span class="warn">Preview only: enable sending and set an IP.</span>';
    } catch (err) { res.innerHTML = `<span class="err">${esc(err.message)}</span>`; }
  });
  el.querySelector('#sSave').addEventListener('click', async () => {
    try { await save(); close(); toast('Settings saved', 'ok'); }
    catch (err) { toast(err.message, 'err'); }
  });
}

// ===== Export =================================================================================
export function exportDialog() {
  const l = layout();
  if (!l) return;
  const p = S.project;
  const nameBase = slug(`${p.name}-${l.name}`);
  const { el } = openDialog(`
    <div class="dlg">
      <div class="dlg-head"><h2>Export “${esc(l.name)}”</h2><button class="icon" data-close>✕</button></div>
      <div class="dlg-body">
        <div class="card">
          <h3>MagicQ Outputs plan view (grid)</h3>
          <p class="muted" style="margin:0">Turns this layout into a MagicQ Output grid of head numbers. In MagicQ: <b>Outputs → View Plan → View Grid → Grid Action → Import Grid</b> reads <code>gridN.csv</code> from the show folder.</p>
          <div class="row">
            <label>Grid ID<input type="number" id="gId" min="1" max="9999" value="1"></label>
            <label>Cell size m<input type="number" id="gCell" step="0.05" min="0.05" value="${Math.max(l.gridSize || 0.5, l.fixtureSize || 0.5)}"></label>
            <label>Border cells<input type="number" id="gPad" min="0" max="5" value="1"></label>
          </div>
          <div id="gInfo" class="muted"></div>
          <div class="row">
            <button id="gDownload">Download gridN.csv</button>
            <button id="gWrite" ${S.settings?.showFolder ? '' : 'disabled title="Set the MagicQ show folder in Settings"'}>Write to show folder</button>
            <button id="gWriteLoad" ${S.settings?.showFolder ? '' : 'disabled title="Set the MagicQ show folder in Settings"'}>Write + load in MagicQ</button>
          </div>
        </div>

        <div class="card">
          <h3>MagicVis positions (XYZ)</h3>
          <p class="muted" style="margin:0">CSV with Head No, DMX, X/Y/Z in metres. In MagicQ: <b>Patch → View Chans → Import Heads → “Vis only”</b>. Y (height) uses this layout's trim height (${l.height ?? 6} m).</p>
          <div class="row">
            <label class="check" style="flex-direction:row"><input type="checkbox" id="vFlipX"> Flip left/right</label>
            <label class="check" style="flex-direction:row"><input type="checkbox" id="vFlipZ"> Flip front/back</label>
            <button id="vDownload">Download XYZ CSV</button>
          </div>
        </div>

        <div class="card">
          <h3>Paperwork</h3>
          <div class="row">
            <button id="pPrint">Print / PDF</button>
            <button id="pSvg">Download SVG</button>
            <button id="pPng">Download PNG</button>
            <button id="pList">Patch list CSV</button>
          </div>
          <p class="muted" style="margin:0">Uses the current label mode (${esc(S.prefs.labelMode.toUpperCase())}). Switch to DMX or ID+DMX first for a patch plot.</p>
        </div>

        <div class="card">
          <h3>Backup</h3>
          <div class="row"><button id="bJson">Download show backup (.json)</button></div>
        </div>
      </div>
    </div>`, { wide: true });

  const items = () => l.items.filter((i) => S.headsByNo.has(i.headNo));
  const grid = () => buildGrid(items(), { cellSize: +el.querySelector('#gCell').value || 0.5, padding: Math.max(0, +el.querySelector('#gPad').value || 0) });
  const gid = () => Math.max(1, Math.min(9999, parseInt(el.querySelector('#gId').value, 10) || 1));
  const updateInfo = () => {
    const g = grid();
    el.querySelector('#gInfo').innerHTML = !g.cols ? 'No heads on this layout.' :
      `${g.cols} × ${g.rows} cells${g.moved.length ? ` · <span class="warn">${g.moved.length} head(s) shared a cell and were nudged: ${g.moved.slice(0, 10).join(', ')}${g.moved.length > 10 ? '…' : ''}. Use a smaller cell size to avoid this.</span>` : ''}${g.tooBig ? ' · <span class="warn">That is a very large grid. Try a bigger cell size.</span>' : ''}`;
  };
  el.querySelector('#gCell').addEventListener('input', updateInfo);
  el.querySelector('#gPad').addEventListener('input', updateInfo);
  updateInfo();

  el.querySelector('#gDownload').addEventListener('click', () => download(`grid${gid()}.csv`, gridToCSV(grid().cells), 'text/csv'));
  const write = async (load) => {
    try {
      const r = await api.writeGrid(gid(), gridToCSV(grid().cells), load);
      toast(load ? `Wrote ${r.file} and asked MagicQ to load grid ${gid()}` : `Wrote ${r.file}`, 'ok');
    } catch (err) { toast(err.message, 'err'); }
  };
  el.querySelector('#gWrite').addEventListener('click', () => write(false));
  el.querySelector('#gWriteLoad').addEventListener('click', () => write(true));

  el.querySelector('#vDownload').addEventListener('click', () => {
    // Plan y runs downstage; MagicQ Z is depth. Default: Z = −y (upstage positive). Flip to invert.
    const csv = buildVisCSV(S.headsByNo, l, { flipX: el.querySelector('#vFlipX').checked, flipZ: !el.querySelector('#vFlipZ').checked });
    download(`${nameBase}-xyz.csv`, csv, 'text/csv');
  });

  const svgText = () => exportSVG({ title: `${p.name} · ${l.name}`, subtitle: `${items().length} heads · labels: ${S.prefs.labelMode.toUpperCase()} · ${new Date().toLocaleDateString()}` });
  el.querySelector('#pSvg').addEventListener('click', () => download(`${nameBase}.svg`, svgText(), 'image/svg+xml'));
  el.querySelector('#pPng').addEventListener('click', async () => {
    const svg = svgText();
    const img = new Image();
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    img.onload = () => {
      const scale = 2;
      const c = document.createElement('canvas');
      c.width = img.width * scale; c.height = img.height * scale;
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob((b) => download(`${nameBase}.png`, b), 'image/png');
    };
    img.onerror = () => toast('PNG export failed', 'err');
    img.src = url;
  });
  el.querySelector('#pPrint').addEventListener('click', () => {
    const w = window.open('', '_blank');
    if (!w) return toast('Allow pop-ups to print', 'err');
    w.document.write(`<!DOCTYPE html><title>${esc(p.name)} – ${esc(l.name)}</title><style>@page{size:landscape;margin:10mm}html,body{margin:0;background:#fff}svg{width:100%;height:auto;max-height:100vh}</style>${svgText().replace(/^<\?xml[^>]*>/, '')}<script>onload=()=>{print()}<\/script>`);
    w.document.close();
  });
  el.querySelector('#pList').addEventListener('click', () => download(`${nameBase}-patch.csv`, buildPatchListCSV(S.headsByNo, l, S.prefs.dmxFormat), 'text/csv'));
  el.querySelector('#bJson').addEventListener('click', () => download(`${slug(p.name)}.mqlayouts.json`, JSON.stringify(p, null, 2), 'application/json'));
}

/** Offer a re-sync after the watched patch file changes. */
export async function patchFileChanged() {
  try {
    const { file, text } = await api.readPatchFile();
    importDialog(text, file.split(/[\\/]/).pop());
  } catch (err) { toast(err.message, 'err'); }
}

