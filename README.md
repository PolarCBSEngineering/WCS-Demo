# Protected area forest loss monitor (demo)

> **SYNTHETIC DATA – ILLUSTRATIVE ONLY.** Every number, alert and shape in this repo is invented. "Demo PA Alpha" is fictitious, and its polygon is deliberately placed over open ocean so it can't be mistaken for a real place.

**Live demo:** https://polarcbsengineering.github.io/WCS-Demo/

A single-page, front-end-only demo built with HTML + JS, [MapLibre GL](https://maplibre.org/) and [Chart.js](https://www.chartjs.org/). It has no backend. The only external requests are for basemap style/tiles from OpenFreeMap, with map labels hidden.

## Run it

```bash
python3 -m http.server 8080   # then open http://localhost:8080
```

It has to be served over HTTP because the page fetches `data/synthetic-pa-alpha.json`; opening `index.html` as a file won't work. You can also host it as-is on GitHub Pages, since the libraries are vendored in `vendor/`.

## Features

- Persistent red banner: SYNTHETIC DATA – ILLUSTRATIVE ONLY
- Header with a PA selector and a data-version badge
- Filters: year range (2001–2024), canopy threshold (10–75%), zone (All/Core/Buffer), alert confidence toggle
- KPI tiles: 2000 tree cover (ha), loss in the selected (end) year (ha and %), cumulative loss over the range (ha), unconfirmed alerts in the last 90 days
- Map: loss cells coloured by loss year, tree-cover cells, Core/Buffer outlines, alert points by status
- Annual loss bar chart, with a hatched band marking a *method change – trends not comparable*
- Alerts table with New / Verified / False positive status and Verify / False positive / Undo buttons (kept in this tab only)
- Audit drawer: clicking any KPI tile or chart bar shows the formula, indicator ID/version, source dataset/version, timestamps and a placeholder means-of-verification link
- Every filter updates the KPIs, map, chart and table together, all from one compute pass
- Caveats footer

## How the numbers are calculated

Values come from the synthetic per-cell hectare values (`ha`, `lossHa`) in the JSON:

| Indicator | Definition |
|---|---|
| Tree cover 2000 | Σ `ha` of cells in zone with `canopy2000 ≥ T` |
| Loss in year Y | Σ `lossHa` of those cells with `lossYear = Y` (Y = end of the year range); % = ÷ tree cover 2000 |
| Cumulative loss | Σ `lossHa` with `Y0 ≤ lossYear ≤ Y1` |
| Unconfirmed alerts (90 d) | count of `New` alerts in zone, dated within 90 days before the reference date, and within the year range and confidence filter |

## Project layout

```
index.html                 page
src/app.js                 state, computation, map, chart, table, audit drawer
src/styles.css             styles (responsive, accessible contrast)
data/synthetic-pa-alpha.json   generated synthetic dataset
scripts/generate-data.mjs  seeded generator for the dataset (npm run data)
scripts/copy-vendor.mjs    copies library builds into vendor/ (npm run vendor)
vendor/                    maplibre-gl 5.x, chart.js 4.x
```

## Rebuilding the data and libraries

```bash
npm install
npm run vendor   # refresh vendor/ from node_modules
npm run data     # regenerate the synthetic dataset (deterministic seed)
```

## Caveats

- Tree cover loss is not deforestation.
- Alerts are unconfirmed until verified.
- All data are synthetic.
