#!/usr/bin/env node
// MagicQ Layouts server: serves the web app, stores projects, and relays commands to MagicQ over UDP.

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './store.js';
import { MagicQBridge, DEFAULT_PORTS } from './magicq.js';
import { cmd } from '../shared/commands.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 8077;
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = path.resolve(process.env.MQL_DATA || path.join(ROOT, 'data'));
const MAX_BODY = 25 * 1024 * 1024; // background images are stored inline as data URLs
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

const STATIC = [
  { prefix: '/shared/', dir: path.join(ROOT, 'shared') },
  { prefix: '/', dir: path.join(ROOT, 'public') },
];
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.csv': 'text/csv; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

const store = new Store(DATA_DIR);
await store.init();

// ---- Server-sent events -----------------------------------------------------------------------
const clients = new Set();
function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) res.write(msg);
}

const bridge = new MagicQBridge(() => store.settings, (entry) => broadcast('log', { ...entry, at: Date.now() }));

// ---- Watched patch file -----------------------------------------------------------------------
let watched = null;
function setupWatch() {
  if (watched) { fs.unwatchFile(watched); watched = null; }
  const file = store.settings.watchPatchFile;
  if (!file || !/\.csv$/i.test(file)) return;
  watched = path.resolve(file);
  fs.watchFile(watched, { interval: 1500 }, (cur, prev) => {
    if (cur.mtimeMs !== prev.mtimeMs && cur.size > 0) broadcast('patchfile', { file: watched, mtime: cur.mtimeMs });
  });
}
setupWatch();

// ---- Helpers ----------------------------------------------------------------------------------
function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body) || typeof body === 'string';
  res.writeHead(status, { 'Content-Type': isBuf ? 'text/plain; charset=utf-8' : 'application/json', 'Cache-Control': 'no-store', ...headers });
  res.end(isBuf ? body : JSON.stringify(body));
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error('Request too large'), { status: 413 });
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return {};
  try { return JSON.parse(text); }
  catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }); }
}

function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => i.address);
}

async function serveStatic(req, res, pathname) {
  for (const { prefix, dir } of STATIC) {
    if (!pathname.startsWith(prefix)) continue;
    let rel = decodeURIComponent(pathname.slice(prefix.length));
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(dir, rel);
    if (!file.startsWith(dir + path.sep)) return send(res, 403, 'Forbidden');
    try {
      const data = await fsp.readFile(file);
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      return res.end(data);
    } catch {
      if (prefix === '/') return send(res, 404, 'Not found');
    }
  }
  return send(res, 404, 'Not found');
}

// ---- API --------------------------------------------------------------------------------------
async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // drop "api"
  const m = req.method;

  if (parts[0] === 'info' && m === 'GET') {
    return send(res, 200, { name: pkg.name, version: pkg.version, port: PORT, addresses: lanAddresses(), defaultPorts: DEFAULT_PORTS });
  }

  if (parts[0] === 'events' && m === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write(`event: hello\ndata: {}\n\n`);
    clients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 20000);
    req.on('close', () => { clearInterval(ping); clients.delete(res); });
    return;
  }

  if (parts[0] === 'settings') {
    if (m === 'GET') return send(res, 200, store.settings);
    if (m === 'PUT') {
      const s = await store.saveSettings(await readBody(req));
      setupWatch();
      return send(res, 200, s);
    }
  }

  if (parts[0] === 'projects') {
    const id = parts[1];
    if (!id && m === 'GET') return send(res, 200, await store.listProjects());
    if (!id && m === 'POST') return send(res, 201, await store.createProject(await readBody(req)));
    if (id && m === 'GET') return send(res, 200, await store.getProject(id));
    if (id && m === 'PUT') return send(res, 200, await store.saveProject(id, await readBody(req)));
    if (id && m === 'DELETE') { await store.deleteProject(id); return send(res, 200, { ok: true }); }
  }

  if (parts[0] === 'magicq' && m === 'POST') {
    const body = await readBody(req);
    if (parts[1] === 'send') {
      return send(res, 200, await bridge.send(body.commands));
    }
    if (parts[1] === 'grid') {
      // Write gridN.csv into the MagicQ show folder, then ask MagicQ to load it.
      const gridId = parseInt(body.gridId, 10);
      if (!(gridId >= 1 && gridId <= 9999)) throw Object.assign(new Error('Grid id must be 1–9999'), { status: 400 });
      if (typeof body.csv !== 'string' || !/^[0-9.,;\r\n]*$/.test(body.csv)) throw Object.assign(new Error('Grid CSV may only contain head numbers'), { status: 400 });
      const folder = store.settings.showFolder;
      if (!folder) throw Object.assign(new Error('Set the MagicQ show folder in Settings first'), { status: 400 });
      const file = path.join(path.resolve(folder), `grid${gridId}.csv`);
      await fsp.writeFile(file, body.csv);
      broadcast('log', { level: 'info', text: `Wrote ${file}`, at: Date.now() });
      const result = body.load ? await bridge.send(cmd.loadGrid(gridId), { allowGridLoad: true }) : null;
      return send(res, 200, { ok: true, file, result });
    }
  }

  if (parts[0] === 'patchfile' && m === 'GET') {
    const file = store.settings.watchPatchFile;
    if (!file || !/\.csv$/i.test(file)) throw Object.assign(new Error('No patch file is being watched'), { status: 400 });
    const text = await fsp.readFile(path.resolve(file), 'utf8');
    return send(res, 200, { file, text });
  }

  return send(res, 404, { error: 'Unknown API route' });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
    return await serveStatic(req, res, url.pathname);
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    if (!res.headersSent) send(res, status, { error: err.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`\n  MagicQ Layouts ${pkg.version}`);
  console.log(`  Local:   http://localhost:${PORT}`);
  if (HOST === '0.0.0.0') for (const a of lanAddresses()) console.log(`  Network: http://${a}:${PORT}   (open on a tablet)`);
  console.log(`  Data:    ${DATA_DIR}\n`);
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { bridge.close(); server.close(); process.exit(0); });
