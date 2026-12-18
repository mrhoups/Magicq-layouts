import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { startServer } from '../server/app.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mql-test-'));

/** Raw request so we can set any Host header. */
function request(port, { method = 'GET', path: p = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

test('server: API basics, JSON-only writes and Host check', async () => {
  const srv = await startServer({ dataDir: tmp(), port: 0, defaultShare: false });
  try {
    const info = JSON.parse((await request(srv.port, { path: '/api/info' })).body);
    assert.equal(info.shared, false);
    assert.deepEqual(info.addresses, []);

    // A cross-site "simple" POST (text/plain) must be refused.
    const csrf = await request(srv.port, { method: 'POST', path: '/api/magicq/send', headers: { 'Content-Type': 'text/plain' }, body: '{"commands":["3H"]}' });
    assert.equal(csrf.status, 415);

    const ok = await request(srv.port, { method: 'POST', path: '/api/magicq/send', headers: { 'Content-Type': 'application/json' }, body: '{"commands":["3H"]}' });
    assert.equal(ok.status, 200);
    assert.equal(JSON.parse(ok.body).dryRun, true);

    // DNS rebinding: a hostname other than localhost or an IP is rejected.
    assert.equal((await request(srv.port, { path: '/', headers: { Host: 'evil.example.com' } })).status, 421);
    assert.equal((await request(srv.port, { path: '/', headers: { Host: `localhost:${srv.port}` } })).status, 200);
    assert.equal((await request(srv.port, { path: '/', headers: { Host: `192.168.1.20:${srv.port}` } })).status, 200);

    // Static traversal stays inside public/
    assert.equal((await request(srv.port, { path: '/shared/../server/app.js' })).status, 404);
    assert.equal((await request(srv.port, { path: '/%E0%A4%A' })).status, 400);
  } finally {
    await srv.close();
  }
});

test('server: sharing on the network can be switched at runtime', async () => {
  const srv = await startServer({ dataDir: tmp(), port: 0, defaultShare: false });
  try {
    assert.equal(srv.host, '127.0.0.1');
    await srv.setSharing(true);
    assert.equal(srv.host, '0.0.0.0');
    assert.equal(srv.shared, true);
    assert.equal((await request(srv.port, { path: '/api/info' })).status, 200);
    await srv.setSharing(false);
    assert.equal(srv.host, '127.0.0.1');
  } finally {
    await srv.close();
  }
});

test('server: falls back to another port when the preferred one is busy', async () => {
  const blocker = http.createServer().listen(0, '127.0.0.1');
  await new Promise((r) => blocker.once('listening', r));
  const busy = blocker.address().port;
  const srv = await startServer({ dataDir: tmp(), port: busy, portFallback: true, defaultShare: false });
  try {
    assert.notEqual(srv.port, busy);
  } finally {
    await srv.close();
    blocker.close();
  }
});

test('server: skips a port that another server answers on, even on a different address', async () => {
  const other = http.createServer((q, r) => r.end('other')).listen(0, '0.0.0.0');
  await new Promise((r) => other.once('listening', r));
  const taken = other.address().port;
  const srv = await startServer({ dataDir: tmp(), port: taken, portFallback: true, defaultShare: false });
  try {
    assert.notEqual(srv.port, taken);
  } finally {
    await srv.close();
    other.close();
  }
});
