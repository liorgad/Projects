import { readFileSync, existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { createApp } from './app.js';
import { createStride } from './sources/stride.js';

const STOPS_FILE = new URL('../data/stops.json', import.meta.url);
const REFRESH_MS = 24 * 3600 * 1000;
const port = Number(process.env.PORT) || 3000;

const stops = existsSync(STOPS_FILE) ? JSON.parse(readFileSync(STOPS_FILE, 'utf8')) : [];
const app = createApp({ stops, password: process.env.SITE_PASSWORD });

async function refreshStops() {
  try {
    const fresh = await createStride().fetchAllStops(new Date().toISOString().slice(0, 10));
    if (fresh.length) app.setStops(fresh);
    console.log(`stops refreshed: ${fresh.length}`);
  } catch (err) {
    console.error('stops refresh failed:', err.message);
  }
}

app.listen(port, '0.0.0.0', () => {
  console.log(`Bus tracker on http://localhost:${port}`);
  for (const addrs of Object.values(networkInterfaces())) {
    for (const a of addrs ?? []) if (a.family === 'IPv4' && !a.internal) console.log(`  on your network: http://${a.address}:${port}`);
  }
  if (!stops.length) refreshStops(); // first run without a bundled list
  setInterval(refreshStops, REFRESH_MS).unref();
});
