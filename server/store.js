// JSON file storage for projects and settings. Everything lives in one data folder
// (default ./data) so a show can be backed up by copying that folder.

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const ID_RE = /^[a-z0-9-]{1,64}$/;

export const DEFAULT_SETTINGS = {
  magicq: {
    enabled: false,
    host: '',
    protocol: 'crep', // crep | crep-noheader | osc
    port: 6553,
  },
  // Optional: MagicQ show folder on this computer (for writing gridN.csv and loading it remotely).
  showFolder: '',
  // Optional: a patch CSV to watch; the app offers to re-sync when it changes.
  watchPatchFile: '',
  // Serve the app to tablets on the network (undefined = the launcher's default).
  shareOnNetwork: undefined,
};

export class Store {
  constructor(dir) {
    this.dir = dir;
    this.projectsDir = path.join(dir, 'projects');
    this.settingsFile = path.join(dir, 'settings.json');
  }

  async init() {
    await fs.mkdir(this.projectsDir, { recursive: true });
    this.settings = await this.readJSON(this.settingsFile, {});
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...this.settings,
      magicq: { ...DEFAULT_SETTINGS.magicq, ...(this.settings.magicq || {}) },
    };
  }

  async readJSON(file, fallback) {
    try { return JSON.parse(await fs.readFile(file, 'utf8')); }
    catch (err) { if (err.code === 'ENOENT') return fallback; throw err; }
  }

  async writeJSON(file, value) {
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(value, null, 2));
    await fs.rename(tmp, file);
  }

  projectFile(id) {
    if (!ID_RE.test(id)) throw Object.assign(new Error('Bad project id'), { status: 400 });
    return path.join(this.projectsDir, `${id}.json`);
  }

  async listProjects() {
    const files = (await fs.readdir(this.projectsDir)).filter((f) => f.endsWith('.json'));
    const out = [];
    for (const f of files) {
      try {
        const p = JSON.parse(await fs.readFile(path.join(this.projectsDir, f), 'utf8'));
        out.push({ id: p.id, name: p.name, updatedAt: p.updatedAt, heads: p.patch?.length ?? 0, layouts: p.layouts?.length ?? 0 });
      } catch { /* skip unreadable files */ }
    }
    return out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }

  async getProject(id) {
    const p = await this.readJSON(this.projectFile(id), null);
    if (!p) throw Object.assign(new Error('Project not found'), { status: 404 });
    return p;
  }

  async createProject(data = {}) {
    const id = crypto.randomUUID().slice(0, 8) + '-' + Date.now().toString(36);
    const now = new Date().toISOString();
    const project = {
      id,
      name: String(data.name || 'Untitled show').slice(0, 120),
      createdAt: now,
      updatedAt: now,
      patch: Array.isArray(data.patch) ? data.patch : [],
      layouts: Array.isArray(data.layouts) && data.layouts.length ? data.layouts : [newLayout('Stage plot')],
      view: data.view || {},
      sets: Array.isArray(data.sets) ? data.sets : [],
    };
    await this.writeJSON(this.projectFile(id), project);
    return project;
  }

  async saveProject(id, project) {
    const file = this.projectFile(id);
    const saved = { ...project, id, updatedAt: new Date().toISOString() };
    await this.writeJSON(file, saved);
    return { id, updatedAt: saved.updatedAt };
  }

  async deleteProject(id) {
    await fs.rm(this.projectFile(id), { force: true });
  }

  async saveSettings(next) {
    const s = next || {};
    this.settings = {
      ...this.settings,
      ...pick(s, ['showFolder', 'watchPatchFile', 'shareOnNetwork']),
      magicq: { ...this.settings.magicq, ...pick(s.magicq || {}, ['enabled', 'host', 'protocol', 'port']) },
    };
    if (this.settings.shareOnNetwork !== undefined) this.settings.shareOnNetwork = !!this.settings.shareOnNetwork;
    this.settings.magicq.enabled = !!this.settings.magicq.enabled;
    this.settings.magicq.host = String(this.settings.magicq.host || '').trim();
    this.settings.magicq.port = parseInt(this.settings.magicq.port, 10) || 0;
    await this.writeJSON(this.settingsFile, this.settings);
    return this.settings;
  }
}

function pick(obj, keys) {
  return Object.fromEntries(keys.filter((k) => obj[k] !== undefined).map((k) => [k, obj[k]]));
}

export function newLayout(name) {
  return {
    id: crypto.randomUUID().slice(0, 8),
    name,
    items: [],
    annotations: [],
    fixtureSize: 0.5,
    gridSize: 0.5,
    snap: true,
    height: 6,
    background: null,
  };
}
