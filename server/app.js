// MagicQ Layouts server: serves the web app, stores projects, and relays commands to MagicQ over UDP.
// Used by the command line (server/index.js) and by the desktop app (desktop/main.js).

import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './store.js';
import { MagicQBridge, DEFAULT_PORTS } from './magicq.js';
import { cmd } from '../shared/commands.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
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

export function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => i.address);
}

const httpError = (status, message) => Object.assign(new Error(message), { status });

/**
 * Start the server.
 * @param {object} opts
 * @param {string} opts.dataDir       where shows and settings are stored
 * @param {number} [opts.port=8077]   preferred port
 * @param {boolean} [opts.portFallback] try the next ports (then any free port) if busy
 * @param {string} [opts.host]        fixed bind address; when omitted, the "share on network" setting decides
 * @param {boolean} [opts.defaultShare] share on the network when the user has not chosen yet
 * @param {object} [opts.app]         extra fields for /api/info (e.g. { desktop: true })
 * @param {(msg:string)=>void} [opts.log]
 */
export async function startServer(opts) {
  const { dataDir, port: preferredPort = 8077, portFallback = false, host: fixedHost, defaultShare = true, app = {}, log = () => {} } = opts;
  const store = new Store(dataDir);
  await store.init();

  const sharing = () => (fixedHost ? fixedHost !== '127.0.0.1' && fixedHost !== 'localhost' : store.settings.shareOnNetwork ?? defaultShare);
  const bindHost = () => fixedHost || (sharing() ? '0.0.0.0' : '127.0.0.1');
  let port = preferredPort;
  let host = bindHost();

  // ---- Server-sent events ---------------------------------------------------------------------
  const clients = new Set();
  const broadcast = (event, data) => {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) res.write(msg);
  };

  const bridge = new MagicQBridge(() => store.settings, (entry) => broadcast('log', { ...entry, at: Date.now() }));

  // ---- Watched patch file ---------------------------------------------------------------------
  let watched = null;
  const setupWatch = () => {
    if (watched) { fs.unwatchFile(watched); watched = null; }
    const file = store.settings.watchPatchFile;
    if (!file || !/\.csv$/i.test(file)) return;
    watched = path.resolve(file);
    fs.watchFile(watched, { interval: 1500 }, (cur, prev) => {
      if (cur.mtimeMs !== prev.mtimeMs && cur.size > 0) broadcast('patchfile', { file: watched, mtime: cur.mtimeMs });
    });
  };
  setupWatch();

  // ---- Helpers --------------------------------------------------------------------------------
  const send = (res, status, body, headers = {}) => {
    const isText = Buffer.isBuffer(body) || typeof body === 'string';
    res.writeHead(status, { 'Content-Type': isText ? 'text/plain; charset=utf-8' : 'application/json', 'Cache-Control': 'no-store', ...headers });
    res.end(isText ? body : JSON.stringify(body));
  };

  const readBody = async (req) => {
    // Requiring JSON forces a CORS preflight, so other websites in the user's browser cannot post here.
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw httpError(415, 'Expected application/json');
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) throw httpError(413, 'Request too large');
      chunks.push(chunk);
    }
    const text = Buffer.concat(chunks).toString('utf8');
    if (!text) return {};
    try { return JSON.parse(text); }
    catch { throw httpError(400, 'Invalid JSON'); }
  };

  // Accept only IP literals and localhost in the Host header (blocks DNS-rebinding attacks).
  const hostAllowed = (h = '') => {
    const name = h.replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
    return name === 'localhost' || /^[\d.]+$/.test(name) || name.includes(':');
  };

  const serveStatic = async (req, res, pathname) => {
    for (const { prefix, dir } of STATIC) {
      if (!pathname.startsWith(prefix)) continue;
      let rel;
      try { rel = decodeURIComponent(pathname.slice(prefix.length)); } catch { return send(res, 400, 'Bad path'); }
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
  };

  const info = () => ({
    name: pkg.name, version: pkg.version, port, shared: sharing(), canChangeSharing: !fixedHost,
    addresses: sharing() ? lanAddresses() : [], defaultPorts: DEFAULT_PORTS, ...app,
  });

  // ---- API ------------------------------------------------------------------------------------
  const api = async (req, res, url) => {
    const parts = url.pathname.split('/').filter(Boolean).slice(1); // drop "api"
    const m = req.method;

    if (parts[0] === 'info' && m === 'GET') return send(res, 200, info());

    if (parts[0] === 'events' && m === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write('event: hello\ndata: {}\n\n');
      clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 20000);
      req.on('close', () => { clearInterval(ping); clients.delete(res); });
      return;
    }

    if (parts[0] === 'settings') {
      if (m === 'GET') return send(res, 200, store.settings);
      if (m === 'PUT') {
        const before = bindHost();
        const s = await store.saveSettings(await readBody(req));
        setupWatch();
        send(res, 200, s);
        if (bindHost() !== before) res.on('finish', () => relisten().catch((e) => log(`Re-listen failed: ${e.message}`)));
        return;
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
      if (parts[1] === 'send') return send(res, 200, await bridge.send(body.commands));
      if (parts[1] === 'grid') {
        // Write gridN.csv into the MagicQ show folder, then ask MagicQ to load it.
        const gridId = parseInt(body.gridId, 10);
        if (!(gridId >= 1 && gridId <= 9999)) throw httpError(400, 'Grid id must be 1–9999');
        if (typeof body.csv !== 'string' || !/^[0-9.,;\r\n]*$/.test(body.csv)) throw httpError(400, 'Grid CSV may only contain head numbers');
        const folder = store.settings.showFolder;
        if (!folder) throw httpError(400, 'Set the MagicQ show folder in Settings first');
        const file = path.join(path.resolve(folder), `grid${gridId}.csv`);
        await fsp.writeFile(file, body.csv);
        broadcast('log', { level: 'info', text: `Wrote ${file}`, at: Date.now() });
        const result = body.load ? await bridge.send(cmd.loadGrid(gridId), { allowGridLoad: true }) : null;
        return send(res, 200, { ok: true, file, result });
      }
    }

    if (parts[0] === 'patchfile' && m === 'GET') {
      const file = store.settings.watchPatchFile;
      if (!file || !/\.csv$/i.test(file)) throw httpError(400, 'No patch file is being watched');
      const text = await fsp.readFile(path.resolve(file), 'utf8');
      return send(res, 200, { file, text });
    }

    return send(res, 404, { error: 'Unknown API route' });
  };

  const server = http.createServer(async (req, res) => {
    try {
      if (!hostAllowed(req.headers.host)) return send(res, 421, 'Misdirected request');
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
      return await serveStatic(req, res, url.pathname);
    } catch (err) {
      const status = err.status || 500;
      if (status === 500) log(err.stack || String(err));
      if (!res.headersSent) send(res, status, { error: err.message });
    }
  });

  const listenOn = (p, h) => new Promise((resolve, reject) => {
    const onError = (err) => { server.off('listening', onOk); reject(err); };
    const onOk = () => { server.off('error', onError); resolve(server.address().port); };
    server.once('error', onError);
    server.once('listening', onOk);
    server.listen(p, h);
  });

  // Some systems let 127.0.0.1:N and 0.0.0.0:N coexist, which would hide another server. Probe first.
  const portAnswers = (p) => new Promise((resolve) => {
    const sock = net.connect({ host: '127.0.0.1', port: p });
    const done = (v) => { sock.destroy(); resolve(v); };
    sock.setTimeout(300, () => done(false));
    sock.once('connect', () => done(true));
    sock.once('error', () => done(false));
  });

  const listen = async () => {
    host = bindHost();
    const candidates = portFallback ? [port, ...Array.from({ length: 10 }, (_, i) => preferredPort + 1 + i), 0] : [port];
    let lastErr;
    for (const p of candidates) {
      if (portFallback && p !== 0 && !server.listening && await portAnswers(p)) { lastErr = Object.assign(new Error(`Port ${p} is in use`), { code: 'EADDRINUSE' }); continue; }
      try { port = await listenOn(p, host); return; }
      catch (err) { lastErr = err; if (err.code !== 'EADDRINUSE') throw err; }
    }
    throw lastErr;
  };

  /** Re-bind after the "share on network" setting changes. Browsers reconnect on their own. */
  const relisten = async () => {
    await new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections?.(); });
    await listen();
    log(`Now listening on ${host}:${port}`);
    handle.onRelisten?.(handle);
  };

  await listen();

  const handle = {
    server, store, dataDir,
    get port() { return port; },
    get host() { return host; },
    get shared() { return sharing(); },
    get url() { return `http://127.0.0.1:${port}`; },
    lanUrls: () => (sharing() ? lanAddresses().map((a) => `http://${a}:${port}`) : []),
    setSharing: async (on) => {
      if (fixedHost) return;
      await store.saveSettings({ shareOnNetwork: !!on });
      if (bindHost() !== host) await relisten();
    },
    onRelisten: null,
    close: async () => {
      if (watched) fs.unwatchFile(watched);
      bridge.close();
      for (const res of clients) res.end();
      await new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections?.(); });
    },
  };
  return handle;
}
