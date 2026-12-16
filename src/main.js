import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import * as sat from 'satellite.js';
import { StatusBar, Style } from '@capacitor/status-bar';
import { Browser } from '@capacitor/browser';
import { Capacitor } from '@capacitor/core';
import { CHOKEPOINTS } from './chokepoints.js';
import './style.css';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const FC = (features = []) => ({ type: 'FeatureCollection', features });
const pt = (lon, lat, properties = {}) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties });
const sleepTimeout = (p, ms = 20000) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error('timeout')), ms))]);
const getJSON = async (url) => { const r = await sleepTimeout(fetch(url)); if (!r.ok) throw new Error(r.status); return r.json(); };
const getText = async (url) => { const r = await sleepTimeout(fetch(url)); if (!r.ok) throw new Error(r.status); return r.text(); };
const ago = (t) => { const m = Math.max(0, (Date.now() - t) / 60000); return m < 60 ? `${Math.round(m)}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`; };
const store = { get: (k, d) => { try { const v = localStorage.getItem('horus.' + k); return v ? JSON.parse(v) : d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem('horus.' + k, JSON.stringify(v)); } catch {} } };

let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }

/* ---------- clock ---------- */
setInterval(() => { $('#clock').textContent = new Date().toISOString().slice(11, 19) + 'Z'; }, 1000);

/* ---------- map ---------- */
const CARTO = ['a', 'b', 'c', 'd'].map((s) => `https://${s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png`);
const map = new maplibregl.Map({
  container: 'map',
  center: [20, 25], zoom: 1.6, minZoom: 1, maxPitch: 60,
  attributionControl: false,
  style: {
    version: 8,
    projection: { type: 'globe' },
    sources: {
      base: { type: 'raster', tiles: CARTO, tileSize: 256, maxzoom: 18, attribution: '© OpenStreetMap © CARTO' },
      imagery: { type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 17, attribution: 'Esri' },
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#05080c' } },
      { id: 'base', type: 'raster', source: 'base' },
      { id: 'imagery', type: 'raster', source: 'imagery', layout: { visibility: 'none' } },
    ],
  },
});
map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');

/* ---------- layer definitions ---------- */
const AIRCRAFT_CAT = { 2: 'Light (under 15,500 lb)', 3: 'Small (15,500–75,000 lb)', 4: 'Large (75,000–300,000 lb)', 5: 'High-vortex large (e.g. B-757)', 6: 'Heavy (over 300,000 lb)', 7: 'High performance', 8: 'Rotorcraft', 9: 'Glider', 10: 'Lighter than air', 12: 'Ultralight', 14: 'Drone (UAV)', 15: 'Space vehicle' };
const GDACS_TYPES = { EQ: 'Earthquake', TC: 'Tropical cyclone', FL: 'Flood', VO: 'Volcano', WF: 'Wildfire', DR: 'Drought', TS: 'Tsunami' };
const quakeClass = (m) => m >= 8 ? 'Great earthquake.' : m >= 7 ? 'Major earthquake, capable of serious damage.' : m >= 6 ? 'Strong earthquake, can damage buildings near the epicentre.' : m >= 5 ? 'Moderate earthquake, may damage weak structures nearby.' : m >= 4 ? 'Light earthquake, widely felt but rarely damaging.' : 'Minor earthquake, usually felt only close to the epicentre.';
const magColor = ['interpolate', ['linear'], ['get', 'mag'], 2.5, '#ffd24a', 4.5, '#ff9a3c', 6, '#ff4d5e'];
const LAYERS = [
  { id: 'quakes', name: 'Earthquakes', desc: 'USGS · M2.5+ last 24h', color: '#ff9a3c', on: true, every: 300,
    spec: { type: 'circle', paint: { 'circle-radius': ['interpolate', ['linear'], ['get', 'mag'], 2.5, 3, 5, 8, 7, 18], 'circle-color': magColor, 'circle-opacity': 0.75, 'circle-stroke-color': '#fff', 'circle-stroke-width': 0.6 } },
    load: async () => {
      const j = await getJSON('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson');
      return FC(j.features.map((f) => pt(f.geometry.coordinates[0], f.geometry.coordinates[1], { mag: f.properties.mag, place: f.properties.place, time: f.properties.time, depth: f.geometry.coordinates[2], url: f.properties.url, tsunami: f.properties.tsunami, magType: f.properties.magType, pager: f.properties.alert, felt: f.properties.felt, cdi: f.properties.cdi, mmi: f.properties.mmi, sig: f.properties.sig, status: f.properties.status, updated: f.properties.updated })));
    },
    info: (p) => ({ title: `M${(+p.mag).toFixed(1)} earthquake`, badge: p.pager ? 'PAGER ' + String(p.pager).toUpperCase() : 'USGS', badgeCls: { green: 'g', yellow: 'o', orange: 'o', red: 'r' }[p.pager] || '',
      text: `${quakeClass(+p.mag)} ${(+p.depth) > 300 ? 'A deep-focus event, so shaking at the surface is usually weak for its size.' : (+p.depth) < 20 ? 'Shallow, which tends to make shaking stronger near the epicentre.' : ''}`.trim(),
      rows: { Location: p.place, Time: new Date(p.time).toISOString().replace('T', ' ').slice(0, 19) + 'Z (' + ago(p.time) + ')', Magnitude: `${(+p.mag).toFixed(1)} ${p.magType || ''}`.trim(), Depth: (+p.depth).toFixed(0) + ' km', Tsunami: p.tsunami ? 'Flagged by NOAA' : 'No flag', 'Felt reports': p.felt ? `${p.felt} (intensity ${(+p.cdi).toFixed(1)})` : null, 'Max intensity (MMI)': p.mmi ? (+p.mmi).toFixed(1) : null, 'Significance': p.sig, 'Review status': p.status, 'Last updated': p.updated ? ago(p.updated) : null },
      links: [{ label: 'USGS event page', url: p.url }] }) },

  { id: 'flights', name: 'Aircraft', desc: 'OpenSky · current view, zoom 4+', color: '#7cc4ff', on: true, every: 45, view: true,
    spec: { type: 'symbol', layout: { 'icon-image': 'plane', 'icon-size': 0.55, 'icon-rotate': ['get', 'hdg'], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true }, paint: { 'icon-color': '#7cc4ff', 'icon-halo-color': '#001018', 'icon-halo-width': 1 } },
    load: async () => {
      if (map.getZoom() < 4) { toast('Zoom in to load aircraft'); return FC(); }
      const b = map.getBounds(); const c = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
      const q = `lamin=${c(b.getSouth(), -90, 90).toFixed(2)}&lomin=${c(b.getWest(), -180, 180).toFixed(2)}&lamax=${c(b.getNorth(), -90, 90).toFixed(2)}&lomax=${c(b.getEast(), -180, 180).toFixed(2)}`;
      const j = await getJSON('https://opensky-network.org/api/states/all?extended=1&' + q);
      return FC((j.states || []).filter((s) => s[5] != null && s[6] != null && !s[8]).slice(0, 1500).map((s) => pt(s[5], s[6], { icao: s[0], call: (s[1] || '').trim(), country: s[2], alt: s[7], galt: s[13], spd: s[9], hdg: s[10] || 0, vr: s[11], sq: s[14], cat: s[17], seen: s[4] * 1000 })));
    },
    info: (p) => { const em = { 7500: 'HIJACK', 7600: 'RADIO FAILURE', 7700: 'GENERAL EMERGENCY' }[p.sq]; return { title: p.call || p.icao, badge: em || 'ADS-B', badgeCls: em ? 'r' : '',
      text: em ? `Transponder code ${p.sq} means ${em.toLowerCase()}.` : '',
      rows: { Callsign: p.call, ICAO24: p.icao, 'Registered in': p.country, Type: AIRCRAFT_CAT[p.cat], 'Barometric altitude': p.alt != null ? `${Math.round(p.alt * 3.281).toLocaleString()} ft (${Math.round(p.alt)} m)` : null, 'GPS altitude': p.galt != null ? Math.round(p.galt * 3.281).toLocaleString() + ' ft' : null, 'Ground speed': p.spd != null ? `${Math.round(p.spd * 1.944)} kt (${Math.round(p.spd * 3.6)} km/h)` : null, Heading: Math.round(p.hdg) + '°', 'Vertical rate': p.vr != null ? (p.vr > 0.5 ? 'Climbing ' : p.vr < -0.5 ? 'Descending ' : 'Level ') + Math.round(Math.abs(p.vr) * 196.85) + ' ft/min' : null, Squawk: p.sq, 'Last signal': p.seen ? ago(p.seen) : null },
      links: [{ label: 'Open track on ADS-B Exchange', url: 'https://globe.adsbexchange.com/?icao=' + p.icao }] }; } },

  { id: 'sats', name: 'Satellites', desc: 'CelesTrak · bright objects, live orbit', color: '#c79bff', on: false, every: 3,
    spec: { type: 'circle', paint: { 'circle-radius': ['case', ['==', ['get', 'iss'], 1], 6, 3], 'circle-color': ['case', ['==', ['get', 'iss'], 1], '#fff', '#c79bff'], 'circle-stroke-color': '#c79bff', 'circle-stroke-width': 1, 'circle-opacity': 0.9 } },
    load: () => satFrame(),
    info: (p) => ({ title: p.name, badge: 'NORAD ' + p.norad, wiki: p.iss ? 'International_Space_Station' : null,
      text: p.iss ? 'Crewed research laboratory in low Earth orbit, built and operated by an international partnership.' : (+p.alt) > 30000 ? 'Geostationary-belt object.' : (+p.alt) < 2000 ? 'Low Earth orbit object.' : 'Medium or high Earth orbit object.',
      rows: { 'Current altitude': Math.round(p.alt).toLocaleString() + ' km', Speed: (+p.vel).toFixed(2) + ' km/s (' + Math.round(p.vel * 3600).toLocaleString() + ' km/h)', 'Orbit period': (+p.period).toFixed(1) + ' min', Inclination: (+p.inc).toFixed(1) + '°', Perigee: Math.round(p.perigee) + ' km', Apogee: Math.round(p.apogee) + ' km', 'Intl. designator': p.intl },
      links: [{ label: 'CelesTrak record', url: 'https://celestrak.org/satcat/records.php?CATNR=' + p.norad }] }) },

  { id: 'hazards', name: 'Natural events', desc: 'NASA EONET · fires, storms, volcanoes', color: '#ff6b3c', on: true, every: 900,
    spec: { type: 'circle', paint: { 'circle-radius': 6, 'circle-color': ['match', ['get', 'cat'], 'Wildfires', '#ff6b3c', 'Severe Storms', '#5aa9ff', 'Volcanoes', '#e04bd0', 'Floods', '#2fd4c0', 'Sea and Lake Ice', '#bfe9ff', '#ffd24a'], 'circle-opacity': 0.85, 'circle-stroke-color': '#000', 'circle-stroke-width': 0.8 } },
    load: async () => {
      const j = await getJSON('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=300');
      const out = [];
      for (const e of j.events) {
        const g = [...e.geometry].reverse().find((x) => x.type === 'Point'); if (!g) continue;
        out.push(pt(g.coordinates[0], g.coordinates[1], { title: e.title, cat: e.categories[0]?.title || 'Event', time: Date.parse(g.date), link: e.link, desc: e.description, mag: g.magnitudeValue != null ? `${g.magnitudeValue} ${g.magnitudeUnit || ''}`.trim() : null, srcs: (e.sources || []).map((x) => ({ id: x.id, url: x.url })).slice(0, 3), first: Date.parse(e.geometry[0].date), updates: e.geometry.length }));
      }
      return FC(out);
    },
    info: (p) => ({ title: p.title, badge: p.cat, text: p.desc || '',
      rows: { Category: p.cat, 'Size / intensity': p.mag, 'First observed': p.first ? ago(p.first) + ' ago' : null, 'Latest update': ago(p.time) + ' ago', 'Position updates': p.updates > 1 ? p.updates : null },
      links: [...(p.srcs || []).map((x) => ({ label: 'Source: ' + x.id, url: x.url })), { label: 'NASA EONET record', url: p.link }] }) },

  { id: 'gdacs', name: 'Disaster alerts', desc: 'GDACS · UN/EU global alert levels', color: '#ff4d5e', on: true, every: 900,
    spec: { type: 'circle', paint: { 'circle-radius': 9, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-width': 2.5, 'circle-stroke-color': ['match', ['get', 'level'], 'Red', '#ff4d5e', 'Orange', '#ffb020', '#3ddc84'] } },
    load: async () => {
      const j = await getJSON('https://www.gdacs.org/gdacsapi/api/events/geteventlist/MAP');
      return FC((j.features || []).filter((f) => f.geometry?.type === 'Point').map((f) => pt(f.geometry.coordinates[0], f.geometry.coordinates[1], { name: f.properties.name || f.properties.eventname, type: f.properties.eventtype, level: f.properties.alertlevel, country: f.properties.country, time: Date.parse(f.properties.fromdate), until: Date.parse(f.properties.todate), desc: f.properties.description, score: f.properties.alertscore, sev: f.properties.severitydata?.severitytext, report: f.properties.url?.report, current: f.properties.iscurrent })));
    },
    info: (p) => ({ title: p.name || 'Alert', badge: (p.level || '').toUpperCase() + ' ALERT', badgeCls: { Red: 'r', Orange: 'o', Green: 'g' }[p.level] || '', text: p.desc || '',
      rows: { Type: GDACS_TYPES[p.type] || p.type, 'Alert level': p.level, 'Alert score': p.score, Severity: p.sev, Country: p.country, Started: ago(p.time) + ' ago', Status: p.current === 'true' || p.current === true ? 'Ongoing' : null },
      links: p.report ? [{ label: 'GDACS report', url: p.report }] : [] }) },

  { id: 'choke', name: 'Maritime chokepoints', desc: 'Strategic straits and canals', color: '#2fd4c0', on: true, static: true,
    spec: { type: 'circle', paint: { 'circle-radius': 6, 'circle-color': 'rgba(47,212,192,.15)', 'circle-stroke-color': '#2fd4c0', 'circle-stroke-width': 2 } },
    load: async () => FC(CHOKEPOINTS.map((c) => pt(c.lon, c.lat, { ...c, name: c.name }))),
    info: (p) => ({ title: p.name, badge: p.kind.toUpperCase(), text: p.about, rows: { ...p.facts, 'Main risks': p.risks }, wiki: p.wiki, kw: p.kw }) },

  { id: 'cables', name: 'Submarine cables', desc: 'TeleGeography cable map', color: '#5b8def', on: false, every: 86400,
    spec: { type: 'line', paint: { 'line-color': '#5b8def', 'line-width': 1, 'line-opacity': 0.7 } },
    load: async () => { const j = await getJSON('https://www.submarinecablemap.com/api/v3/cable/cable-geo.json'); return j; },
    info: (p) => ({ title: p.name || 'Cable', rows: {} }) },

  { id: 'night', name: 'Day / night', desc: 'Solar terminator', color: '#8397ac', on: true, every: 60, noCount: true, below: true,
    spec: { type: 'fill', paint: { 'fill-color': '#000814', 'fill-opacity': 0.38 } },
    load: async () => terminator() },
];

/* ---------- satellites ---------- */
let satRecs = [];
async function loadTLE() {
  const cached = store.get('tle', null);
  let txt;
  if (cached && Date.now() - cached.t < 6 * 3600e3) txt = cached.txt;
  else { txt = await getText('https://celestrak.org/NORAD/elements/gp.php?GROUP=visual&FORMAT=tle'); store.set('tle', { t: Date.now(), txt }); }
  const L = txt.split(/\r?\n/).map((s) => s.trimEnd()).filter(Boolean);
  satRecs = [];
  for (let i = 0; i + 2 < L.length; i += 3) {
    try {
      const l1 = L[i + 1], l2 = L[i + 2], n = parseFloat(l2.substring(52, 63)), e = parseFloat('0.' + l2.substring(26, 33).trim());
      const a = Math.cbrt(398600.4418 / Math.pow((n * 2 * Math.PI) / 86400, 2));
      satRecs.push({ name: L[i].trim(), rec: sat.twoline2satrec(l1, l2), norad: l1.substring(2, 7).trim(), intl: l1.substring(9, 17).trim(), inc: parseFloat(l2.substring(8, 16)), period: 1440 / n, perigee: a * (1 - e) - 6378.137, apogee: a * (1 + e) - 6378.137 });
    } catch {}
  }
}
async function satFrame() {
  if (!satRecs.length) await loadTLE();
  const now = new Date(); const gmst = sat.gstime(now); const out = [];
  for (const s of satRecs) {
    const pv = sat.propagate(s.rec, now); if (!pv.position) continue;
    const g = sat.eciToGeodetic(pv.position, gmst);
    const v = pv.velocity ? Math.hypot(pv.velocity.x, pv.velocity.y, pv.velocity.z) : 0;
    out.push(pt(sat.degreesLong(g.longitude), sat.degreesLat(g.latitude), { name: s.name, alt: g.height, vel: v, iss: /ISS \(ZARYA\)/.test(s.name) ? 1 : 0, norad: s.norad, intl: s.intl, inc: s.inc, period: s.period, perigee: s.perigee, apogee: s.apogee }));
  }
  return FC(out);
}

/* ---------- terminator ---------- */
function terminator() {
  const rad = Math.PI / 180, n = Date.now() / 86400000 + 2440587.5 - 2451545.0;
  const L = (280.46 + 0.9856474 * n) % 360, g = ((357.528 + 0.9856003 * n) % 360) * rad;
  const lam = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad, eps = 23.439 * rad;
  let dec = Math.asin(Math.sin(eps) * Math.sin(lam)); if (Math.abs(dec) < 1e-4) dec = 1e-4;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam)) / rad;
  const gmst = (((18.697374558 + 24.06570982441908 * n) % 24) + 24) % 24 * 15;
  const sunLon = ((((ra - gmst) % 360) + 540) % 360) - 180;
  const ring = [];
  for (let lon = -180; lon <= 180; lon += 2) ring.push([lon, Math.atan(-Math.cos((lon - sunLon) * rad) / Math.tan(dec)) / rad]);
  const pole = dec > 0 ? -90 : 90;
  ring.push([180, pole], [-180, pole], ring[0]);
  return FC([{ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: {} }]);
}

/* ---------- plane icon ---------- */
function planeIcon() {
  const s = 48, c = document.createElement('canvas'); c.width = c.height = s; const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.beginPath();
  x.moveTo(24, 3); x.lineTo(28, 18); x.lineTo(45, 29); x.lineTo(45, 33); x.lineTo(28, 28); x.lineTo(27, 40); x.lineTo(33, 44); x.lineTo(33, 46); x.lineTo(24, 44); x.lineTo(15, 46); x.lineTo(15, 44); x.lineTo(21, 40); x.lineTo(20, 28); x.lineTo(3, 33); x.lineTo(3, 29); x.lineTo(20, 18); x.closePath(); x.fill();
  return x.getImageData(0, 0, s, s);
}

/* ---------- layer engine ---------- */
const state = {}; // id -> { on, count, timer }
const saved = store.get('layers', {});
LAYERS.forEach((l) => { state[l.id] = { on: saved[l.id] ?? l.on, count: 0, timer: null, loading: false }; });
let ready = false;

function totalCount() { return LAYERS.reduce((a, l) => a + (l.noCount || !state[l.id].on ? 0 : state[l.id].count), 0); }
function updateCounts() {
  $('#count').textContent = totalCount().toLocaleString();
  LAYERS.forEach((l) => { const el = $(`#cnt-${l.id}`); if (el) el.textContent = state[l.id].on && !l.noCount ? state[l.id].count : ''; });
}
function setNet(ok) { const n = $('#net'); n.className = 'dot ' + (ok ? 'ok' : 'bad'); }

async function refreshLayer(l, quiet = true) {
  const st = state[l.id]; if (!st.on || st.loading || !ready) return;
  st.loading = true;
  try {
    const data = await l.load();
    data.features.forEach((f, i) => { if (f.properties) f.properties.rid = i; });
    l.reg = data.features.map((f) => f.properties);
    map.getSource(l.id)?.setData(data);
    st.count = data.features.length; setNet(true);
    if (l.id === 'quakes' || l.id === 'hazards' || l.id === 'gdacs') buildAlerts(l.id, data);
  } catch (e) { if (!quiet || e.message !== 'timeout') { setNet(false); toast(`${l.name}: feed unavailable`); } }
  st.loading = false; updateCounts();
}
function schedule(l) {
  clearInterval(state[l.id].timer);
  if (state[l.id].on && l.every && !l.static) state[l.id].timer = setInterval(() => document.hidden || refreshLayer(l), l.every * 1000);
}
function setLayerOn(l, on) {
  state[l.id].on = on; store.set('layers', Object.fromEntries(LAYERS.map((x) => [x.id, state[x.id].on])));
  const vis = on ? 'visible' : 'none';
  ['', '-halo'].forEach((s) => map.getLayer('l-' + l.id + s) && map.setLayoutProperty('l-' + l.id + s, 'visibility', vis));
  if (on) refreshLayer(l); else state[l.id].count = 0;
  schedule(l); updateCounts();
}

/* ---------- alerts feed ---------- */
const alertBuf = { quakes: [], hazards: [], gdacs: [] };
function buildAlerts(id, data) {
  alertBuf[id] = data.features.map((f) => {
    const p = f.properties;
    if (id === 'quakes') return p.mag >= 5 ? { t: p.time, lvl: p.mag >= 6.5 ? 'red' : 'orange', tag: 'M' + (+p.mag).toFixed(1), text: p.place } : null;
    if (id === 'gdacs') return { t: p.time, lvl: (p.level || '').toLowerCase() === 'red' ? 'red' : (p.level || '').toLowerCase() === 'orange' ? 'orange' : 'green', tag: p.type || 'GDACS', text: `${p.name || ''} ${p.country ? '· ' + p.country : ''}` };
    return { t: p.time, lvl: 'grey', tag: p.cat, text: p.title };
  }).filter(Boolean);
  const all = Object.values(alertBuf).flat().sort((a, b) => (b.t || 0) - (a.t || 0)).slice(0, 80);
  $('#pane-alerts').innerHTML = all.length ? all.map((a) => `<div class="item"><div class="t">${esc(a.text)}</div><div class="m"><span class="badge b-${a.lvl}">${esc(a.tag)}</span><span>${a.t ? ago(a.t) : ''}</span></div></div>`).join('') : '<div class="empty">No alerts loaded yet.</div>';
}

/* ---------- news ---------- */
const FEEDS = [['BBC World', 'https://feeds.bbci.co.uk/news/world/rss.xml'], ['Al Jazeera', 'https://www.aljazeera.com/xml/rss/all.xml'], ['NYT World', 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml']];
let NEWS_ITEMS = [];
async function loadNews() {
  const res = await Promise.allSettled(FEEDS.map(async ([src, url]) => {
    let txt; try { txt = await getText(url); } catch (e) { if (Capacitor.isNativePlatform()) throw e; txt = await getText('https://api.allorigins.win/raw?url=' + encodeURIComponent(url)); }
    const doc = new DOMParser().parseFromString(txt, 'text/xml');
    return [...doc.querySelectorAll('item')].slice(0, 20).map((i) => ({ src, title: i.querySelector('title')?.textContent?.trim(), link: i.querySelector('link')?.textContent?.trim(), t: Date.parse(i.querySelector('pubDate')?.textContent || '') || 0 }));
  }));
  const items = res.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])).filter((x) => x.title && /^https?:/.test(x.link || '')).sort((a, b) => b.t - a.t).slice(0, 60);
  NEWS_ITEMS = items;
  $('#pane-news').innerHTML = items.length ? items.map((n, i) => `<div class="item" data-i="${i}"><div class="t">${esc(n.title)}</div><div class="m"><span class="badge b-grey">${esc(n.src)}</span><span>${n.t ? ago(n.t) : ''}</span></div></div>`).join('') : '<div class="empty">News feeds unavailable.</div>';
  $('#pane-news').onclick = (e) => { const it = e.target.closest('.item'); if (it) Browser.open({ url: items[+it.dataset.i].link }).catch(() => window.open(items[+it.dataset.i].link, '_blank')); };
}

async function loadKp() {
  try { const j = await getJSON('https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json'); const kp = parseFloat(j[j.length - 1][1]); $('#kp').textContent = kp.toFixed(1); $('#kp').style.color = kp >= 5 ? 'var(--bad)' : kp >= 4 ? 'var(--warn)' : ''; } catch {}
}

/* ---------- UI ---------- */
function buildLayerPane() {
  $('#pane-layers').innerHTML = LAYERS.map((l) => `<div class="layer" data-id="${l.id}"><span class="swatch" style="background:${l.color}"></span><div class="nm"><b>${esc(l.name)}</b><small>${esc(l.desc)}</small></div><span class="n" id="cnt-${l.id}"></span><span class="sw ${state[l.id].on ? 'on' : ''}"></span></div>`).join('');
  $('#pane-layers').onclick = (e) => {
    const row = e.target.closest('.layer'); if (!row) return;
    const l = LAYERS.find((x) => x.id === row.dataset.id); const on = !state[l.id].on;
    row.querySelector('.sw').classList.toggle('on', on); setLayerOn(l, on);
  };
}
$('#pane-about').innerHTML = `<div class="about">
<p><b>Horus</b> is an open-source-intelligence viewer. Everything shown comes from public feeds fetched directly by your device; nothing is sent to a Horus server and no account is needed.</p>
<p><b>Sources:</b> USGS · OpenSky Network · NASA EONET · GDACS · CelesTrak · NOAA SWPC · TeleGeography · BBC, Al Jazeera, NYT RSS · basemap © OpenStreetMap contributors, © CARTO, imagery © Esri.</p>
<p>Aircraft and satellite positions are indicative, not for navigation. Inspired by the MIT-licensed Osiris project.</p></div>`;

const sheet = $('#sheet');
$('#grabber').onclick = () => sheet.classList.toggle('collapsed');
let startY = null;
sheet.addEventListener('touchstart', (e) => { if (e.target.closest('#grabber,#tabs')) startY = e.touches[0].clientY; }, { passive: true });
sheet.addEventListener('touchend', (e) => { if (startY == null) return; const d = e.changedTouches[0].clientY - startY; if (d > 30) sheet.classList.add('collapsed'); if (d < -30) sheet.classList.remove('collapsed'); startY = null; });
$('#tabs').onclick = (e) => {
  const b = e.target.closest('button'); if (!b) return;
  document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('on', p.id === 'pane-' + b.dataset.tab));
  sheet.classList.remove('collapsed');
};

let is3d = true, isSat = false;
$('#btn3d').classList.add('on');
$('#btn3d').onclick = () => { is3d = !is3d; map.setProjection({ type: is3d ? 'globe' : 'mercator' }); $('#btn3d').classList.toggle('on', is3d); $('#btn3d').textContent = is3d ? '3D' : '2D'; };
$('#btnsat').onclick = () => { isSat = !isSat; map.setLayoutProperty('imagery', 'visibility', isSat ? 'visible' : 'none'); $('#btnsat').classList.toggle('on', isSat); };
$('#btnrefresh').onclick = async () => {
  const b = $('#btnrefresh'); b.classList.add('spin');
  await Promise.all([...LAYERS.filter((l) => !l.static).map((l) => refreshLayer(l, false)), loadNews(), loadKp()]);
  b.classList.remove('spin'); toast('Updated');
};

const wikiCache = {};
let detailToken = 0;
function openExternal(url) { Browser.open({ url }).catch(() => window.open(url, '_blank', 'noopener')); }
function showDetail(l, f, lngLat) {
  const full = l.reg?.[f.properties.rid] ?? f.properties;
  const d = l.info(full); const rows = Object.entries(d.rows || {}).filter(([, v]) => v != null && v !== '' && v !== 'undefined' && v !== 'NaN');
  const links = (d.links || []).filter((x) => x.url && /^https?:/.test(x.url));
  const token = ++detailToken;
  $('#detail-body').innerHTML = `
    <div class="dh">${d.badge ? `<span class="bdg ${d.badgeCls || ''}">${esc(d.badge)}</span>` : ''}<span class="dl" style="color:${l.color}">${esc(l.name)}</span></div>
    <h3>${esc(d.title)}</h3>
    ${d.text ? `<p class="dt">${esc(d.text)}</p>` : ''}
    <dl class="dg">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}<dt>Position</dt><dd>${lngLat.lat.toFixed(3)}, ${lngLat.lng.toFixed(3)}</dd></dl>
    <div id="d-news"></div><div id="d-wiki"></div>
    ${links.length ? `<div class="dlinks">${links.map((x) => `<a class="ext" href="${esc(x.url)}">${esc(x.label)}</a>`).join('')}</div>` : ''}`;
  $('#detail').classList.remove('hidden'); $('#detail').scrollTop = 0; sheet.classList.add('collapsed');
  if (d.kw) {
    const hits = NEWS_ITEMS.filter((n) => d.kw.some((k) => n.title.toLowerCase().includes(k))).slice(0, 3);
    $('#d-news').innerHTML = hits.length ? `<h4>In the news</h4>${hits.map((n) => `<a class="ext nw" href="${esc(n.link)}">${esc(n.title)}<small>${esc(n.src)} · ${ago(n.t)}</small></a>`).join('')}` : '';
  }
  if (d.wiki) loadWiki(d.wiki).then((w) => { if (w && token === detailToken) $('#d-wiki').innerHTML = `<h4>Background</h4>${w.img ? `<img class="wimg" src="${esc(w.img)}" alt="">` : ''}<p class="dt">${esc(w.text)}</p><a class="ext" href="${esc(w.url)}">Wikipedia (CC BY-SA)</a>`; });
}
async function loadWiki(title) {
  if (wikiCache[title] !== undefined) return wikiCache[title];
  try {
    const j = await getJSON('https://en.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(title));
    return (wikiCache[title] = { text: (j.extract || '').slice(0, 700), img: j.thumbnail?.source, url: j.content_urls?.mobile?.page || j.content_urls?.desktop?.page });
  } catch { return (wikiCache[title] = null); }
}
$('#detail').addEventListener('click', (e) => { const a = e.target.closest('a.ext'); if (a) { e.preventDefault(); openExternal(a.href); } });
$('#detail-x').onclick = () => $('#detail').classList.add('hidden');

/* ---------- boot ---------- */
map.on('load', () => {
  map.addImage('plane', planeIcon(), { sdf: true });
  for (const l of LAYERS) {
    map.addSource(l.id, { type: 'geojson', data: FC() });
    const vis = state[l.id].on ? 'visible' : 'none';
    const spec = { id: 'l-' + l.id, source: l.id, ...l.spec, layout: { ...(l.spec.layout || {}), visibility: vis } };
    map.addLayer(spec, l.below ? undefined : undefined);
    if (!l.noCount) {
      map.on('click', 'l-' + l.id, (e) => { if (e.features?.[0]) showDetail(l, e.features[0], e.lngLat); });
      map.on('mouseenter', 'l-' + l.id, () => (map.getCanvas().style.cursor = 'pointer'));
      map.on('mouseleave', 'l-' + l.id, () => (map.getCanvas().style.cursor = ''));
    }
  }
  // keep the night overlay under the data layers
  const first = LAYERS.find((l) => !l.below); if (first) map.moveLayer('l-night', 'l-' + LAYERS.find((l) => l.id !== 'night' && l.id !== 'cables').id);
  ready = true; buildLayerPane();
  LAYERS.forEach((l) => { if (state[l.id].on) refreshLayer(l, false); schedule(l); });
  updateCounts();
});
let moveT; map.on('moveend', () => { clearTimeout(moveT); moveT = setTimeout(() => { const l = LAYERS.find((x) => x.id === 'flights'); if (state.flights.on) refreshLayer(l); }, 700); });
map.on('click', (e) => { if (!map.queryRenderedFeatures(e.point).some((f) => f.layer.id.startsWith('l-') && f.layer.id !== 'l-night')) $('#detail').classList.add('hidden'); });

buildLayerPane(); loadNews(); loadKp(); setInterval(loadNews, 600000); setInterval(loadKp, 900000);
window.addEventListener('online', () => setNet(true)); window.addEventListener('offline', () => setNet(false));
StatusBar.setStyle({ style: Style.Dark }).catch(() => {}); StatusBar.setBackgroundColor({ color: '#070b10' }).catch(() => {});

if (!Capacitor.isNativePlatform() && 'serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('./sw.js').catch(() => {});
