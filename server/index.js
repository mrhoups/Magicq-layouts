#!/usr/bin/env node
// Command-line entry: `npm start` / `node server/index.js`.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './app.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const srv = await startServer({
  dataDir: path.resolve(process.env.MQL_DATA || path.join(ROOT, 'data')),
  port: Number(process.env.PORT) || 8077,
  host: process.env.HOST || undefined, // unset: follow the "share on network" setting (on by default)
  defaultShare: true,
  log: (m) => console.log(m),
});

const banner = () => {
  console.log(`\n  MagicQ Layouts`);
  console.log(`  Local:   http://localhost:${srv.port}`);
  for (const u of srv.lanUrls()) console.log(`  Network: ${u}   (open on a tablet)`);
  if (!srv.shared) console.log('  Network: off (turn on "Share on network" in Settings)');
  console.log(`  Data:    ${srv.dataDir}\n`);
};
srv.onRelisten = banner;
banner();

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => { await srv.close(); process.exit(0); });
