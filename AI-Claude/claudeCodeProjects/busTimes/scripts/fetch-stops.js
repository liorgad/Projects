// Downloads today's stops from OpenBus and writes data/stops.json (bundled with the site).
import { mkdirSync, writeFileSync } from 'node:fs';
import { createStride } from '../server/sources/stride.js';

const date = new Date().toISOString().slice(0, 10);
const stops = await createStride().fetchAllStops(date);
mkdirSync(new URL('../data/', import.meta.url), { recursive: true });
writeFileSync(new URL('../data/stops.json', import.meta.url), JSON.stringify(stops));
console.log(`wrote ${stops.length} stops for ${date}`);
