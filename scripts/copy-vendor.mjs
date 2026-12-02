// Copies the browser builds of the two libraries into vendor/ so the page
// needs no CDN (the only external calls are basemap tiles).
import { copyFileSync, mkdirSync } from 'node:fs';
mkdirSync('vendor', { recursive: true });
const files = [
  ['node_modules/maplibre-gl/dist/maplibre-gl.js', 'vendor/maplibre-gl.js'],
  ['node_modules/maplibre-gl/dist/maplibre-gl.css', 'vendor/maplibre-gl.css'],
  ['node_modules/chart.js/dist/chart.umd.min.js', 'vendor/chart.umd.min.js'],
];
for (const [from, to] of files) { copyFileSync(from, to); console.log(`${from} -> ${to}`); }
