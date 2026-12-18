// Thin wrapper around the local server's JSON API.

async function request(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { error: text }; }
  if (!res.ok) throw new Error(data?.error || `${res.status} ${res.statusText}`);
  return data;
}

export const api = {
  info: () => request('GET', '/api/info'),
  listProjects: () => request('GET', '/api/projects'),
  createProject: (data) => request('POST', '/api/projects', data),
  getProject: (id) => request('GET', `/api/projects/${encodeURIComponent(id)}`),
  saveProject: (id, p) => request('PUT', `/api/projects/${encodeURIComponent(id)}`, p),
  deleteProject: (id) => request('DELETE', `/api/projects/${encodeURIComponent(id)}`),
  getSettings: () => request('GET', '/api/settings'),
  saveSettings: (s) => request('PUT', '/api/settings', s),
  send: (commands) => request('POST', '/api/magicq/send', { commands }),
  writeGrid: (gridId, csv, load) => request('POST', '/api/magicq/grid', { gridId, csv, load }),
  readPatchFile: () => request('GET', '/api/patchfile'),
  events(handlers) {
    const es = new EventSource('/api/events');
    for (const [name, fn] of Object.entries(handlers)) {
      es.addEventListener(name, (e) => fn(e.data ? JSON.parse(e.data) : null));
    }
    es.onerror = () => handlers.disconnect?.();
    return es;
  },
};
