/* Protected area forest loss monitor – front-end-only demo.
 * All data is SYNTHETIC (data/synthetic-pa-alpha.json). No backend.
 * The only external requests are for basemap style/tiles (OpenFreeMap).
 */
(function () {
  'use strict';

  const DATA_URL = 'data/synthetic-pa-alpha.json';
  const BASEMAP_STYLE = 'https://tiles.openfreemap.org/styles/positron';
  const YEAR_MIN = 2001, YEAR_MAX = 2024;

  // Sequential single-hue ramp (oranges, light -> dark) for loss year.
  // Fixed mapping year -> colour, so a year keeps its colour whatever the filters.
  const RAMP = ['#fdae6b', '#fd8d3c', '#e6550d', '#a63603', '#7f2704'];
  const OUT_OF_RANGE = '#d5d8d2';
  const COVER = '#9fc7a4';
  const ALERT_COLORS = { 'New': '#f2a600', 'Verified': '#b3261e', 'False positive': '#ffffff' };
  const STATUS_ICON = { 'New': '●', 'Verified': '✔', 'False positive': '✕' };

  const INDICATORS = {
    cover2000: {
      title: 'Tree cover in 2000',
      id: 'IND-PA-TC2000', version: 'v1.0',
      formula: 'TC2000 = Σ ha(i)  for cells i in zone\n         where canopy2000(i) ≥ T',
      source: 'treeCover',
    },
    lossYear: {
      title: 'Tree cover loss in selected year',
      id: 'IND-PA-TCL-ANN', version: 'v1.2',
      formula: 'Loss(Y) = Σ lossHa(i)  for cells i in zone\n          where lossYear(i) = Y and canopy2000(i) ≥ T\nLoss%(Y) = Loss(Y) / TC2000 × 100',
      source: 'loss',
    },
    lossCum: {
      title: 'Cumulative tree cover loss',
      id: 'IND-PA-TCL-CUM', version: 'v1.2',
      formula: 'CumLoss = Σ lossHa(i)  for cells i in zone\n          where Y0 ≤ lossYear(i) ≤ Y1 and canopy2000(i) ≥ T\nCumLoss% = CumLoss / TC2000 × 100',
      source: 'loss',
    },
    alerts90: {
      title: 'Unconfirmed alerts, last 90 days',
      id: 'IND-PA-ALR-U90', version: 'v1.0',
      formula: 'U90 = count(alerts a) in zone\n      where status(a) = "New"\n        and refDate − 90 d < date(a) ≤ refDate\n        and year(a) within [Y0, Y1]\n        and confidence filter',
      source: 'alerts',
    },
    annual: {
      title: 'Annual tree cover loss (chart bar)',
      id: 'IND-PA-TCL-ANN', version: 'v1.2',
      formula: 'Loss(Y) = Σ lossHa(i)  for cells i in zone\n          where lossYear(i) = Y and canopy2000(i) ≥ T',
      source: 'loss',
    },
  };

  // ---------- helpers ----------
  const $ = (id) => document.getElementById(id);
  const fmtHa = (v) => `${new Intl.NumberFormat('en', { maximumFractionDigits: v < 100 ? 1 : 0 }).format(v)} ha`;
  const fmtPct = (v) => `${new Intl.NumberFormat('en', { maximumFractionDigits: 2, minimumFractionDigits: 2 }).format(v)}%`;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function hexToRgb(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  function yearColor(year) {
    const t = (year - YEAR_MIN) / (YEAR_MAX - YEAR_MIN);
    const pos = t * (RAMP.length - 1), i = Math.min(RAMP.length - 2, Math.floor(pos)), f = pos - i;
    const a = hexToRgb(RAMP[i]), b = hexToRgb(RAMP[i + 1]);
    return '#' + a.map((v, k) => Math.round(v + (b[k] - v) * f).toString(16).padStart(2, '0')).join('');
  }

  // ---------- state ----------
  const state = { yearFrom: YEAR_MIN, yearTo: YEAR_MAX, canopy: 30, zone: 'All', highOnly: false, paIndex: 0 };
  const statusOverrides = new Map(); // alertId -> status (session only)
  let DATA, PA, map, chart, mapReady = false, selectedAlertId = null, lastFocus = null, lastResult = null;

  const alertStatus = (a) => statusOverrides.get(a.id) || a.status;

  // ---------- computation (single source of truth for every view) ----------
  function compute() {
    const { yearFrom, yearTo, canopy, zone, highOnly } = state;
    const inZone = (z) => zone === 'All' || z === zone;
    const cells = PA.cells.filter((c) => inZone(c.zone) && c.canopy2000 >= canopy);
    const cover2000 = cells.reduce((s, c) => s + c.ha, 0);
    const annual = {};
    for (let y = YEAR_MIN; y <= YEAR_MAX; y++) annual[y] = 0;
    for (const c of cells) if (c.lossYear) annual[c.lossYear] += c.lossHa;
    let cum = 0;
    for (let y = yearFrom; y <= yearTo; y++) cum += annual[y];
    const lossSel = annual[yearTo];

    const ref = new Date(`${DATA.meta.referenceDate}T00:00:00Z`);
    const cutoff = new Date(ref.getTime() - 90 * 86400000);
    const alerts = PA.alerts.filter((a) => {
      const yr = +a.date.slice(0, 4);
      return inZone(a.zone) && (!highOnly || a.confidence === 'High') && yr >= yearFrom && yr <= yearTo;
    });
    const u90 = alerts.filter((a) => {
      const d = new Date(`${a.date}T00:00:00Z`);
      return alertStatus(a) === 'New' && d > cutoff && d <= ref;
    });

    return {
      cells, cover2000, annual, lossSel, cum,
      lossSelPct: cover2000 ? (lossSel / cover2000) * 100 : 0,
      cumPct: cover2000 ? (cum / cover2000) * 100 : 0,
      alerts, u90, cutoff: cutoff.toISOString().slice(0, 10),
    };
  }

  // ---------- render ----------
  function update() {
    const r = compute();
    lastResult = r;
    renderFilterLabels();
    renderKpis(r);
    renderChart(r);
    renderTable(r);
    renderMap(r);
  }

  function renderFilterLabels() {
    const range = state.yearFrom === state.yearTo ? `${state.yearFrom}` : `${state.yearFrom}–${state.yearTo}`;
    $('year-range-label').textContent = range;
    $('year-from').setAttribute('aria-valuetext', `From ${state.yearFrom}`);
    $('year-to').setAttribute('aria-valuetext', `To ${state.yearTo}`);
    $('kpi-year-label').textContent = state.yearTo;
    $('kpi-cum-label').textContent = range;
  }

  function renderKpis(r) {
    const zoneTxt = state.zone === 'All' ? 'all zones' : `${state.zone} zone`;
    $('kpi-cover2000').textContent = fmtHa(r.cover2000);
    $('kpi-cover2000-sub').textContent = `canopy ≥ ${state.canopy}%, ${zoneTxt}`;
    $('kpi-lossYear').textContent = fmtHa(r.lossSel);
    $('kpi-lossYear-sub').textContent = `${fmtPct(r.lossSelPct)} of 2000 cover`;
    $('kpi-lossCum').textContent = fmtHa(r.cum);
    $('kpi-lossCum-sub').textContent = `${fmtPct(r.cumPct)} of 2000 cover`;
    $('kpi-alerts90').textContent = r.u90.length;
    $('kpi-alerts90-sub').textContent = `${r.cutoff} → ${DATA.meta.referenceDate} · ${state.highOnly ? 'high confidence' : 'all confidence'}`;
  }

  // Chart.js plugin: shaded hatched band behind bars for the method-change period.
  const methodBandPlugin = {
    id: 'methodBand',
    beforeDatasetsDraw(c) {
      const mc = DATA.meta.methodChange;
      const x = c.scales.x, area = c.chartArea, ctx = c.ctx;
      const step = x.getPixelForValue(1) - x.getPixelForValue(0);
      const x0 = Math.max(area.left, x.getPixelForValue(mc.from - YEAR_MIN) - step / 2);
      const x1 = Math.min(area.right, x.getPixelForValue(mc.to - YEAR_MIN) + step / 2);
      ctx.save();
      const p = document.createElement('canvas'); p.width = 8; p.height = 8;
      const pc = p.getContext('2d');
      pc.fillStyle = '#eceee9'; pc.fillRect(0, 0, 8, 8);
      pc.strokeStyle = '#cfd3cb'; pc.lineWidth = 2;
      pc.beginPath(); pc.moveTo(0, 8); pc.lineTo(8, 0); pc.moveTo(-2, 2); pc.lineTo(2, -2); pc.moveTo(6, 10); pc.lineTo(10, 6); pc.stroke();
      ctx.fillStyle = ctx.createPattern(p, 'repeat');
      ctx.fillRect(x0, area.top, x1 - x0, area.bottom - area.top);
      ctx.strokeStyle = '#6b7067'; ctx.setLineDash([4, 3]); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x1, area.top); ctx.lineTo(x1, area.bottom); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#3d4139'; ctx.font = '600 11px system-ui, sans-serif'; ctx.textBaseline = 'top';
      const label = mc.label;
      const maxW = x1 - x0 - 8;
      // wrap label into the band
      const words = label.split(' '); let line = '', ly = area.top + 4;
      for (const w of words) {
        const test = line ? `${line} ${w}` : w;
        if (ctx.measureText(test).width > maxW && line) { ctx.fillText(line, x0 + 4, ly); line = w; ly += 13; } else line = test;
      }
      ctx.fillText(line, x0 + 4, ly);
      ctx.restore();
    },
  };

  function renderChart(r) {
    const years = [];
    for (let y = YEAR_MIN; y <= YEAR_MAX; y++) years.push(y);
    const values = years.map((y) => Math.round(r.annual[y] * 10) / 10);
    const colors = years.map((y) => (y >= state.yearFrom && y <= state.yearTo ? yearColor(y) : OUT_OF_RANGE));

    if (!chart) {
      chart = new Chart($('chart'), {
        type: 'bar',
        data: { labels: years.map(String), datasets: [{ label: 'Loss (ha)', data: values, backgroundColor: colors, hoverBackgroundColor: colors, borderRadius: { topLeft: 4, topRight: 4 }, borderSkipped: 'bottom', barPercentage: 0.8, categoryPercentage: 0.92 }] },
        options: {
          responsive: true, maintainAspectRatio: false, animation: { duration: 250 },
          layout: { padding: { top: 4 } },
          plugins: {
            legend: { display: false },
            tooltip: {
              displayColors: false,
              callbacks: {
                title: (items) => `${items[0].label}${+items[0].label <= DATA.meta.methodChange.to ? ' (earlier method)' : ''}`,
                label: (item) => `${fmtHa(item.raw)} · ${fmtPct(lastResult.cover2000 ? (item.raw / lastResult.cover2000) * 100 : 0)} of 2000 cover`,
                footer: () => 'Click for audit trail',
              },
            },
          },
          scales: {
            x: { grid: { display: false }, ticks: { color: '#555a52', maxRotation: 0, autoSkip: true, autoSkipPadding: 6, font: { size: 11 } } },
            y: { beginAtZero: true, grid: { color: '#ebede8' }, border: { display: false }, ticks: { color: '#555a52', font: { size: 11 } }, title: { display: true, text: 'hectares', color: '#555a52', font: { size: 11 } } },
          },
          onHover: (e, els) => { e.native.target.style.cursor = els.length ? 'pointer' : 'default'; },
          onClick: (e, els) => {
            const el = els[0] || chart.getElementsAtEventForMode(e, 'index', { intersect: false }, false)[0];
            if (el) openAudit('annual', { year: YEAR_MIN + el.index });
          },
        },
        plugins: [methodBandPlugin],
      });
    } else {
      chart.data.datasets[0].data = values;
      chart.data.datasets[0].backgroundColor = colors;
      chart.data.datasets[0].hoverBackgroundColor = colors;
      chart.update();
    }

    $('chart-table').innerHTML = years.map((y) => {
      const v = r.annual[y];
      return `<tr><td><button type="button" class="btn-small" data-year="${y}" aria-label="Audit trail for ${y}">${y}</button></td><td>${fmtHa(v)}</td><td>${fmtPct(r.cover2000 ? (v / r.cover2000) * 100 : 0)}</td></tr>`;
    }).join('');
  }

  function renderTable(r) {
    const body = $('alerts-body');
    if (!r.alerts.length) {
      body.innerHTML = `<tr><td colspan="7" class="empty">No alerts match the current filters (synthetic alerts cover 2023–2024).</td></tr>`;
    } else {
      body.innerHTML = r.alerts.map((a) => {
        const s = alertStatus(a);
        const changed = statusOverrides.has(a.id);
        const actions = s === 'New'
          ? `<button type="button" class="btn-small btn-verify" data-action="Verified" data-id="${a.id}" aria-label="Verify ${a.id}">Verify</button>
             <button type="button" class="btn-small" data-action="False positive" data-id="${a.id}" aria-label="Mark ${a.id} as false positive">False positive</button>`
          : changed
            ? `<button type="button" class="btn-small" data-action="New" data-id="${a.id}" aria-label="Undo status change for ${a.id}">Undo</button>`
            : '<span class="panel-note" style="margin:0">—</span>';
        return `<tr data-alert="${a.id}" class="${a.id === selectedAlertId ? 'selected' : ''}">
          <td>${esc(a.id)}</td><td>${esc(a.date)}</td><td>${esc(a.zone)}</td><td>${esc(a.confidence)}</td>
          <td class="num">${a.areaHa.toFixed(2)}</td>
          <td><span class="status status-${s.replace(' ', '-')}"><span aria-hidden="true">${STATUS_ICON[s]}</span>${esc(s)}</span></td>
          <td><div class="actions">${actions}</div></td></tr>`;
      }).join('');
    }
    const counts = r.alerts.reduce((m, a) => { const s = alertStatus(a); m[s] = (m[s] || 0) + 1; return m; }, {});
    $('alerts-count').textContent = `${r.alerts.length} alerts · ${counts['New'] || 0} new · ${counts['Verified'] || 0} verified · ${counts['False positive'] || 0} false positive`;
  }

  // ---------- map ----------
  function cellFeature(c, inRange) {
    const [x0, y0, x1, y1] = c.bbox;
    return {
      type: 'Feature',
      properties: { id: c.id, zone: c.zone, ha: c.ha, canopy2000: c.canopy2000, lossYear: inRange ? c.lossYear : 0, lossHa: inRange ? c.lossHa : 0, color: inRange ? yearColor(c.lossYear) : COVER },
      geometry: { type: 'Polygon', coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]] },
    };
  }

  function renderMap(r) {
    if (!mapReady) return;
    const feats = r.cells.map((c) => cellFeature(c, c.lossYear && c.lossYear >= state.yearFrom && c.lossYear <= state.yearTo));
    map.getSource('cells').setData({ type: 'FeatureCollection', features: feats });
    map.getSource('alerts').setData({
      type: 'FeatureCollection',
      features: r.alerts.map((a) => ({ type: 'Feature', properties: { id: a.id, date: a.date, zone: a.zone, confidence: a.confidence, areaHa: a.areaHa, status: alertStatus(a), selected: a.id === selectedAlertId ? 1 : 0 }, geometry: { type: 'Point', coordinates: [a.lon, a.lat] } })),
    });
  }

  async function loadStyle() {
    const fallback = { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#dfe7ea' } }] };
    try {
      const res = await fetch(BASEMAP_STYLE);
      if (!res.ok) throw new Error(res.status);
      const style = await res.json();
      // Hide every label so no real place names appear on the basemap.
      style.layers = style.layers.filter((l) => l.type !== 'symbol');
      return style;
    } catch (e) {
      console.warn('Basemap unavailable, using plain background.', e);
      return fallback;
    }
  }

  function bounds(ring) {
    const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
    return [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]];
  }

  async function initMap() {
    const style = await loadStyle();
    const paRing = PA.zones.features[0].geometry.coordinates[0];
    map = new maplibregl.Map({ container: 'map', style, bounds: bounds(paRing), fitBoundsOptions: { padding: 30 }, attributionControl: { compact: true, customAttribution: 'SYNTHETIC DATA – invented geometry' }, cooperativeGestures: false });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
    map.on('load', () => {
      map.addSource('pa', { type: 'geojson', data: PA.zones });
      map.addSource('cells', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addSource('alerts', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({ id: 'pa-fill', type: 'fill', source: 'pa', filter: ['==', ['get', 'zone'], 'PA boundary'], paint: { 'fill-color': '#f3f1ea', 'fill-opacity': 0.9 } });
      map.addLayer({ id: 'cells-fill', type: 'fill', source: 'cells', paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['case', ['>', ['get', 'lossYear'], 0], 0.95, 0.55], 'fill-outline-color': 'rgba(255,255,255,0.35)' } });
      map.addLayer({ id: 'pa-line', type: 'line', source: 'pa', filter: ['==', ['get', 'zone'], 'PA boundary'], paint: { 'line-color': '#1f5f3f', 'line-width': 2.5 } });
      map.addLayer({ id: 'core-line', type: 'line', source: 'pa', filter: ['==', ['get', 'zone'], 'Core'], paint: { 'line-color': '#1f5f3f', 'line-width': 2, 'line-dasharray': [2, 1.5] } });
      map.addLayer({
        id: 'alerts-pt', type: 'circle', source: 'alerts',
        paint: {
          'circle-radius': ['case', ['==', ['get', 'selected'], 1], 9, 5.5],
          'circle-color': ['match', ['get', 'status'], 'New', ALERT_COLORS['New'], 'Verified', ALERT_COLORS['Verified'], ALERT_COLORS['False positive']],
          'circle-stroke-color': ['match', ['get', 'status'], 'False positive', '#5f6368', '#1d1d1d'],
          'circle-stroke-width': ['case', ['==', ['get', 'selected'], 1], 3, 1.5],
        },
      });
      for (const layer of ['cells-fill', 'alerts-pt']) {
        map.on('mouseenter', layer, () => { map.getCanvas().style.cursor = 'pointer'; });
        map.on('mouseleave', layer, () => { map.getCanvas().style.cursor = ''; });
      }
      map.on('click', (e) => {
        const alertsHit = map.queryRenderedFeatures(e.point, { layers: ['alerts-pt'] });
        if (alertsHit.length) { selectAlert(alertsHit[0].properties.id, false); return; }
        const cellHit = map.queryRenderedFeatures(e.point, { layers: ['cells-fill'] });
        if (cellHit.length) {
          const p = cellHit[0].properties;
          new maplibregl.Popup({ closeButton: true }).setLngLat(e.lngLat).setHTML(
            `<strong>Cell ${esc(p.id)}</strong> <em>(synthetic)</em><br>Zone: ${esc(p.zone)}<br>Cell area: ${fmtHa(+p.ha)}<br>Canopy 2000: ${p.canopy2000}%<br>` +
            (+p.lossYear ? `Loss: ${fmtHa(+p.lossHa)} in ${p.lossYear}` : 'No loss in selected range')).addTo(map);
        }
      });
      mapReady = true;
      renderMap(lastResult || compute());
    });
  }

  let popup = null;
  function selectAlert(id, fly) {
    selectedAlertId = id;
    const a = PA.alerts.find((x) => x.id === id);
    if (!a) return;
    update();
    if (mapReady) {
      if (fly) map.flyTo({ center: [a.lon, a.lat], zoom: Math.max(map.getZoom(), 11.5), duration: 600 });
      popup?.remove();
      popup = new maplibregl.Popup({ offset: 10 }).setLngLat([a.lon, a.lat]).setHTML(
        `<strong>${esc(a.id)}</strong> <em>(synthetic)</em><br>${esc(a.date)} · ${esc(a.zone)}<br>Confidence: ${esc(a.confidence)}<br>Area: ${a.areaHa.toFixed(2)} ha<br>Status: ${esc(alertStatus(a))}`).addTo(map);
    }
    const row = document.querySelector(`tr[data-alert="${id}"]`);
    row?.scrollIntoView({ block: 'nearest' });
  }

  // ---------- audit drawer ----------
  function openAudit(kind, extra = {}) {
    const ind = INDICATORS[kind];
    const r = lastResult;
    const src = DATA.meta.sources[ind.source];
    const zoneTxt = state.zone === 'All' ? 'All zones' : state.zone;
    let value, title = ind.title;
    switch (kind) {
      case 'cover2000': value = fmtHa(r.cover2000); break;
      case 'lossYear': value = `${fmtHa(r.lossSel)} (${fmtPct(r.lossSelPct)})`; title += ` (${state.yearTo})`; break;
      case 'lossCum': value = `${fmtHa(r.cum)} (${fmtPct(r.cumPct)})`; title += ` (${state.yearFrom}–${state.yearTo})`; break;
      case 'alerts90': value = `${r.u90.length} alerts`; break;
      case 'annual': {
        const v = r.annual[extra.year];
        value = `${fmtHa(v)} (${fmtPct(r.cover2000 ? (v / r.cover2000) * 100 : 0)} of 2000 cover)`;
        title = `Annual tree cover loss – ${extra.year}`;
        break;
      }
    }
    const filters = [
      `Year range: ${state.yearFrom}–${state.yearTo}`,
      `Canopy threshold: ≥ ${state.canopy}%`,
      `Zone: ${zoneTxt}`,
      `Alert confidence: ${state.highOnly ? 'High only' : 'All'}`,
    ];
    const methodNote = kind === 'annual' && extra.year <= DATA.meta.methodChange.to
      ? `<dt>Comparability</dt><dd>${esc(DATA.meta.methodChange.note)}</dd>` : '';
    const sourceLine = (s) => `${esc(s.name)} — <code>${esc(s.id)}</code> ${esc(s.version)}`;
    $('drawer-title').textContent = title;
    $('drawer-body').innerHTML = `
      <dt>Value</dt><dd class="value-big">${esc(value)}</dd>
      <dt>Formula</dt><dd><pre class="formula" tabindex="0" aria-label="Formula (scrolls horizontally)"><code>${esc(ind.formula)}</code></pre></dd>
      <dt>Filters applied</dt><dd>${filters.map(esc).join('<br>')}</dd>
      <dt>Indicator ID / version</dt><dd><code>${esc(ind.id)}</code> ${esc(ind.version)}</dd>
      <dt>Source dataset / version</dt><dd>${sourceLine(src)}${ind.source !== 'treeCover' && kind !== 'alerts90' ? `<br>${sourceLine(DATA.meta.sources.treeCover)} (denominator)` : ''}</dd>
      <dt>Data package</dt><dd>${esc(DATA.meta.dataVersion)} · generated ${esc(DATA.meta.generatedAt)} · reference date ${esc(DATA.meta.referenceDate)}</dd>
      <dt>Computed at</dt><dd>${esc(new Date().toISOString())} (in this browser)</dd>
      ${methodNote}
      <dt>Means of verification</dt><dd><a href="#mov-placeholder" class="mov-link">MoV-${esc(ind.id)}-PLACEHOLDER</a><br><span class="panel-note">Placeholder: would link to field report / imagery evidence. Not available in this demo.</span></dd>`;
    lastFocus = document.activeElement;
    $('drawer').hidden = false; $('scrim').hidden = false;
    $('drawer-close').focus();
  }
  function closeAudit() {
    $('drawer').hidden = true; $('scrim').hidden = true;
    lastFocus?.focus?.();
  }

  // ---------- wiring ----------
  function wire() {
    const from = $('year-from'), to = $('year-to');
    from.addEventListener('input', () => {
      state.yearFrom = +from.value;
      if (state.yearFrom > state.yearTo) { state.yearTo = state.yearFrom; to.value = state.yearTo; }
      update();
    });
    to.addEventListener('input', () => {
      state.yearTo = +to.value;
      if (state.yearTo < state.yearFrom) { state.yearFrom = state.yearTo; from.value = state.yearFrom; }
      update();
    });
    $('canopy').addEventListener('change', (e) => { state.canopy = +e.target.value; update(); });
    $('zone').addEventListener('change', (e) => { state.zone = e.target.value; update(); });
    $('conf-toggle').addEventListener('click', (e) => {
      state.highOnly = !state.highOnly;
      e.currentTarget.setAttribute('aria-pressed', String(state.highOnly));
      $('conf-state').textContent = state.highOnly ? 'High confidence only' : 'All confidence levels';
      update();
    });
    $('reset').addEventListener('click', () => {
      Object.assign(state, { yearFrom: YEAR_MIN, yearTo: YEAR_MAX, canopy: 30, zone: 'All', highOnly: false });
      from.value = YEAR_MIN; to.value = YEAR_MAX; $('canopy').value = '30'; $('zone').value = 'All';
      $('conf-toggle').setAttribute('aria-pressed', 'false'); $('conf-state').textContent = 'All confidence levels';
      update();
    });
    $('pa-select').addEventListener('change', (e) => { state.paIndex = +e.target.value; PA = DATA.protectedAreas[state.paIndex]; update(); });

    document.querySelectorAll('.kpi').forEach((b) => b.addEventListener('click', () => openAudit(b.dataset.kpi)));
    $('chart-table').addEventListener('click', (e) => { const b = e.target.closest('button[data-year]'); if (b) openAudit('annual', { year: +b.dataset.year }); });

    $('alerts-body').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action]');
      if (btn) {
        const id = btn.dataset.id, a = PA.alerts.find((x) => x.id === id);
        if (btn.dataset.action === a.status) statusOverrides.delete(id); else statusOverrides.set(id, btn.dataset.action);
        selectedAlertId = id;
        update();
        // keep keyboard focus on the row's first action after re-render
        document.querySelector(`tr[data-alert="${id}"] button`)?.focus();
        return;
      }
      const row = e.target.closest('tr[data-alert]');
      if (row) selectAlert(row.dataset.alert, true);
    });

    $('drawer-close').addEventListener('click', closeAudit);
    $('scrim').addEventListener('click', closeAudit);
    $('drawer').addEventListener('click', (e) => { if (e.target.closest('.mov-link')) { e.preventDefault(); } });
    document.addEventListener('keydown', (e) => {
      if ($('drawer').hidden) return;
      if (e.key === 'Escape') closeAudit();
      if (e.key === 'Tab') { // simple focus trap
        const f = [...$('drawer').querySelectorAll('button, a[href]')];
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    });
  }

  async function init() {
    const res = await fetch(DATA_URL);
    DATA = await res.json();
    if (!DATA.meta?.synthetic) throw new Error('Refusing to load: dataset is not flagged as synthetic.');
    PA = DATA.protectedAreas[0];
    $('pa-select').innerHTML = DATA.protectedAreas.map((p, i) => `<option value="${i}">${esc(p.name)}</option>`).join('');
    $('version-badge').textContent = `Data ${DATA.meta.dataVersion}`;
    $('version-badge').title = `Dataset version ${DATA.meta.dataVersion}, generated ${DATA.meta.generatedAt}`;
    $('legend-ramp').style.background = `linear-gradient(90deg, ${RAMP.join(', ')})`;
    wire();
    update();
    initMap();
  }

  init().catch((err) => {
    console.error(err);
    document.querySelector('main').insertAdjacentHTML('afterbegin', `<p role="alert" class="panel">Could not load the synthetic dataset (${esc(err.message)}). Serve this folder over HTTP, e.g. <code>python3 -m http.server</code>.</p>`);
  });
})();
