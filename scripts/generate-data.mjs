// Generates data/synthetic-pa-alpha.json
// EVERYTHING produced here is SYNTHETIC and ILLUSTRATIVE ONLY.
// The polygon is invented and deliberately placed over open ocean so it
// cannot be mistaken for any real protected area.
import { writeFileSync, mkdirSync } from 'node:fs';

const SEED = 20241215;
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(SEED);
const between = (a, b) => a + (b - a) * rand();
const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

// ---- Invented geometry (fictitious coordinates, open ocean) ----
const CENTER = [-24.0, -18.0];
const PA_SHAPE = [ // offsets in degrees, irregular octagon
  [-0.20, -0.06], [-0.13, -0.15], [0.02, -0.16], [0.17, -0.11],
  [0.21, 0.02], [0.14, 0.13], [-0.03, 0.15], [-0.17, 0.09],
];
const toRing = (shape, scale = 1, shift = [0, 0]) => {
  const ring = shape.map(([dx, dy]) => [round(CENTER[0] + shift[0] + dx * scale, 5), round(CENTER[1] + shift[1] + dy * scale, 5)]);
  ring.push(ring[0]);
  return ring;
};
const paRing = toRing(PA_SHAPE);
const coreRing = toRing(PA_SHAPE, 0.52, [0.02, 0.01]);

function pointInRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// ---- Grid cells with per-cell hectares ----
const CELL = 0.008; // degrees
const KM_PER_DEG = 111.32;
const fullCellHa = (lat) => (CELL * KM_PER_DEG) * (CELL * KM_PER_DEG * Math.cos((lat * Math.PI) / 180)) * 100;

const xs = paRing.map((p) => p[0]), ys = paRing.map((p) => p[1]);
const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
// Encroachment front: loss pressure is highest along the south-west edge.
const FRONT = [CENTER[0] - 0.2, CENTER[1] - 0.16];

const cells = [];
let n = 0;
for (let x = minX; x < maxX; x += CELL) {
  for (let y = minY; y < maxY; y += CELL) {
    const c = [x + CELL / 2, y + CELL / 2];
    if (!pointInRing(c, paRing)) continue;
    // Edge cells are partly clipped by the boundary -> smaller hectare value.
    const corners = [[x, y], [x + CELL, y], [x, y + CELL], [x + CELL, y + CELL]];
    const insideCorners = corners.filter((p) => pointInRing(p, paRing)).length;
    const clip = insideCorners === 4 ? 1 : between(0.45, 0.9);
    const ha = round(fullCellHa(c[1]) * clip, 2);
    const zone = pointInRing(c, coreRing) ? 'Core' : 'Buffer';
    const canopy2000 = Math.round(Math.min(98, Math.max(5, zone === 'Core' ? between(55, 97) : between(12, 88))));

    // Loss probability: higher in buffer and near the front.
    const d = Math.hypot(c[0] - FRONT[0], c[1] - FRONT[1]);
    const pressure = Math.max(0, 1 - d / 0.42);
    const pLoss = (zone === 'Buffer' ? 0.1 : 0.03) + 0.45 * pressure ** 1.5;
    let lossYear = null, lossHa = 0;
    if (rand() < pLoss) {
      // Later years more likely (accelerating trend) with a few spike years.
      const w = [];
      for (let yr = 2001; yr <= 2024; yr++) w.push(1 + (yr - 2001) * 0.12 + ([2010, 2016, 2019, 2023].includes(yr) ? 1.6 : 0));
      let r = rand() * w.reduce((a, b) => a + b, 0);
      for (let i = 0; i < w.length; i++) { r -= w[i]; if (r <= 0) { lossYear = 2001 + i; break; } }
      lossYear ??= 2024;
      lossHa = round(ha * between(0.15, 0.85), 2);
    }
    cells.push({
      id: `C${String(++n).padStart(4, '0')}`,
      zone,
      ha,
      canopy2000,
      lossYear,
      lossHa,
      bbox: [round(x, 5), round(y, 5), round(x + CELL, 5), round(y + CELL, 5)],
    });
  }
}

// ---- Alerts (2023-2024), mostly near the loss front ----
const REFERENCE_DATE = '2024-12-15';
const ref = new Date(`${REFERENCE_DATE}T00:00:00Z`);
const start = new Date('2023-01-01T00:00:00Z');
const daySpan = Math.round((ref - start) / 86400000);
const alerts = [];
let tries = 0;
while (alerts.length < 190 && tries++ < 20000) {
  const near = rand() < 0.75;
  const lon = near ? FRONT[0] + between(0, 0.28) : between(minX, maxX);
  const lat = near ? FRONT[1] + between(0, 0.24) : between(minY, maxY);
  if (!pointInRing([lon, lat], paRing)) continue;
  // Skew dates toward the recent end.
  const ageDays = Math.floor(daySpan * rand() ** 1.6);
  const date = new Date(ref - ageDays * 86400000).toISOString().slice(0, 10);
  const confidence = rand() < 0.45 ? 'High' : 'Nominal';
  let status = 'New';
  if (ageDays > 60) {
    const r = rand();
    status = r < 0.55 ? 'Verified' : r < 0.8 ? 'False positive' : 'New';
  } else if (ageDays > 20 && rand() < 0.25) status = 'Verified';
  alerts.push({
    id: `ALR-${String(alerts.length + 1).padStart(4, '0')}`,
    date,
    lon: round(lon, 5),
    lat: round(lat, 5),
    zone: pointInRing([lon, lat], coreRing) ? 'Core' : 'Buffer',
    confidence,
    areaHa: round(between(0.1, 3.5), 2),
    status,
  });
}
alerts.sort((a, b) => b.date.localeCompare(a.date));

const data = {
  meta: {
    synthetic: true,
    disclaimer: 'SYNTHETIC DATA – ILLUSTRATIVE ONLY. Generated by scripts/generate-data.mjs. Geometry, values and alerts are invented and do not describe any real place.',
    dataVersion: 'SYNTH-2024.1',
    generatedAt: '2024-12-15T09:00:00Z',
    referenceDate: REFERENCE_DATE,
    seed: SEED,
    cellSizeDeg: CELL,
    years: [2001, 2024],
    methodChange: {
      from: 2001, to: 2010,
      label: 'Method change – trends not comparable',
      note: 'Synthetic illustration: loss for 2001–2010 is assumed to come from an earlier detection method, so it should not be compared directly with 2011–2024.',
    },
    sources: {
      treeCover: { id: 'SYN-TC2000', name: 'Synthetic tree cover 2000 grid', version: 'v1.0-synthetic' },
      loss: { id: 'SYN-TCL', name: 'Synthetic annual tree cover loss grid', version: 'v2024.1-synthetic' },
      alerts: { id: 'SYN-ALERTS', name: 'Synthetic disturbance alerts', version: 'v2024.12-synthetic' },
    },
  },
  protectedAreas: [
    {
      id: 'DEMO-PA-ALPHA',
      name: 'Demo PA Alpha',
      zones: {
        type: 'FeatureCollection',
        features: [
          { type: 'Feature', properties: { zone: 'PA boundary' }, geometry: { type: 'Polygon', coordinates: [paRing] } },
          { type: 'Feature', properties: { zone: 'Core' }, geometry: { type: 'Polygon', coordinates: [coreRing] } },
        ],
      },
      cells,
      alerts,
    },
  ],
};

mkdirSync('data', { recursive: true });
writeFileSync('data/synthetic-pa-alpha.json', JSON.stringify(data));
const lossCells = cells.filter((c) => c.lossYear);
console.log(`cells=${cells.length} lossCells=${lossCells.length} alerts=${alerts.length} totalHa=${round(cells.reduce((a, c) => a + c.ha, 0))}`);
