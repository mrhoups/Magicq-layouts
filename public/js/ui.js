// Small UI helpers: toasts, dialogs, menus, file pickers and downloads.

export function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  document.getElementById('toasts').append(el);
  setTimeout(() => el.remove(), kind === 'err' ? 6000 : 3200);
}

/** Open a modal <dialog> built from HTML. Returns { el, close }. `onClose` runs once. */
export function openDialog(html, { onClose, wide = false } = {}) {
  const dlg = document.createElement('dialog');
  if (wide) dlg.style.width = 'min(980px, 96vw)';
  dlg.innerHTML = html;
  document.body.append(dlg);
  const close = () => dlg.close();
  dlg.addEventListener('close', () => { onClose?.(); dlg.remove(); });
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) close(); // backdrop
    if (e.target.closest('[data-close]')) close();
  });
  dlg.showModal();
  return { el: dlg, close };
}

export function menu(anchor, items) {
  document.querySelector('.menu')?.remove();
  const m = document.createElement('div');
  m.className = 'menu';
  m.setAttribute('role', 'menu');
  for (const it of items) {
    if (it === '-') { m.append(document.createElement('hr')); continue; }
    const b = document.createElement('button');
    b.textContent = it.label;
    if (it.danger) b.classList.add('danger');
    b.addEventListener('click', () => { m.remove(); it.action(); });
    m.append(b);
  }
  document.body.append(m);
  const r = anchor.getBoundingClientRect();
  m.style.left = Math.min(r.left, innerWidth - m.offsetWidth - 8) + 'px';
  m.style.top = r.bottom + 4 + 'px';
  setTimeout(() => document.addEventListener('pointerdown', function off(e) {
    if (!m.contains(e.target)) { m.remove(); document.removeEventListener('pointerdown', off); }
  }), 0);
}

export function pickFile(accept) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files[0] || null);
    input.click();
  });
}

export const readText = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  r.readAsText(file);
});

/** Pick an image and downscale it to at most 3000px so it can live inside the project file. */
export async function pickImage() {
  const file = await pickFile('image/png,image/jpeg,image/webp,image/svg+xml');
  if (!file) return null;
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = url; });
    const max = 3000;
    const s = Math.min(1, max / Math.max(img.naturalWidth || max, img.naturalHeight || max));
    const w = Math.round((img.naturalWidth || 2000) * s), h = Math.round((img.naturalHeight || 1500) * s);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return { src: c.toDataURL('image/jpeg', 0.85), width: w, height: h };
  } catch {
    toast('Could not read that image', 'err');
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function download(filename, content, type = 'text/plain') {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

export const slug = (s) => String(s || 'layout').trim().replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'layout';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * In-app replacement for window.prompt() (which Electron does not support).
 * Resolves to the entered text, or null when cancelled.
 */
export function ask(message, defaultValue = '', { okLabel = 'OK', placeholder = '', allowEmpty = false } = {}) {
  return new Promise((resolve) => {
    let result = null;
    const { el, close } = openDialog(`
      <form class="dlg" method="dialog">
        <div class="dlg-body" style="padding-top:16px">
          <label style="display:flex;flex-direction:column;gap:8px"><span>${esc(message)}</span>
            <input name="v" value="${esc(defaultValue)}" placeholder="${esc(placeholder)}" autocomplete="off"></label>
        </div>
        <div class="dlg-foot"><button type="button" data-close>Cancel</button><button class="primary" type="submit">${esc(okLabel)}</button></div>
      </form>`, { onClose: () => resolve(result) });
    el.style.width = 'min(460px, 94vw)';
    const input = el.querySelector('input');
    input.focus();
    input.select();
    el.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      const v = input.value.trim();
      if (!v && !allowEmpty) { input.focus(); return; }
      result = v;
      close();
    });
  });
}

/** In-app confirm. Resolves true/false. */
export function confirmBox(message, { okLabel = 'OK', danger = false } = {}) {
  return new Promise((resolve) => {
    let result = false;
    const { el, close } = openDialog(`
      <div class="dlg">
        <div class="dlg-body" style="padding-top:16px"><p style="margin:0">${esc(message)}</p></div>
        <div class="dlg-foot"><button data-close>Cancel</button><button class="${danger ? 'danger' : 'primary'}" id="ok">${esc(okLabel)}</button></div>
      </div>`, { onClose: () => resolve(result) });
    el.style.width = 'min(460px, 94vw)';
    const ok = el.querySelector('#ok');
    ok.focus();
    ok.addEventListener('click', () => { result = true; close(); });
  });
}
