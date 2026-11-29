// Bake raw OpenStreetMap Overpass JSON into the compact map file the game loads.
//
// Usage (from tools/):  node bake-map.mjs [input.json] [output.json]
// Defaults: ../osm-raw/latur.json -> ../game/data/map.json
//
// The input is treated as untrusted data: it is only ever JSON.parse'd, and
// only whitelisted fields (geometry, a few numeric tags, road names and the
// curated landmark names) are copied to the output.
//
// Projection: local tangent-plane metres centred on the "Ganj Golai"
// marketplace node.  x = east, z = SOUTH (north is NEGATIVE z), which is the
// Three.js convention where a top-down camera with up = (0,0,-1) shows a
// north-up, non-mirrored map.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const IN = resolve(process.argv[2] || join(here, '..', 'osm-raw', 'latur.json'));
const OUT = resolve(process.argv[3] || join(here, '..', 'game', 'data', 'map.json'));
const SVG_OUT = join(here, '..', 'screenshots', 'reference-osm-northup.svg');

const raw = JSON.parse(readFileSync(IN, 'utf8'));
if (!raw || !Array.isArray(raw.elements)) throw new Error('Unexpected input: no elements[]');

const nodes = new Map();
const ways = [];
for (const e of raw.elements) {
  if (e && e.type === 'node' && Number.isFinite(e.lat) && Number.isFinite(e.lon)) nodes.set(e.id, e);
  else if (e && e.type === 'way' && Array.isArray(e.nodes)) ways.push(e);
}

// ---------------------------------------------------------------- origin
const originNode = [...nodes.values()].find(
  (n) => n.tags && n.tags.name === 'Ganj Golai' && n.tags.amenity === 'marketplace');
if (!originNode) throw new Error('Could not find the "Ganj Golai" marketplace node');
const LAT0 = originNode.lat, LON0 = originNode.lon;
const R = 6371008.8, D2R = Math.PI / 180;
const MX = D2R * R * Math.cos(LAT0 * D2R); // metres per degree lon
const MZ = D2R * R;                         // metres per degree lat

const r1 = (v) => Math.round(v * 10) / 10;
function project(lat, lon) {
  const x = (lon - LON0) * MX;
  const z = -(lat - LAT0) * MZ; // north -> negative z
  return [x, z];
}
const nodeXZ = new Map();
function nxz(id) {
  let p = nodeXZ.get(id);
  if (!p) { const n = nodes.get(id); if (!n) return null; p = project(n.lat, n.lon); nodeXZ.set(id, p); }
  return p;
}
function wayPts(w) {
  const out = [];
  for (const id of w.nodes) { const p = nxz(id); if (p) out.push(p); }
  return out;
}
function flat(pts) { const a = []; for (const [x, z] of pts) a.push(r1(x), r1(z)); return a; }
function dedupe(pts) {
  const out = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.abs(q[0] - p[0]) > 0.05 || Math.abs(q[1] - p[1]) > 0.05) out.push(p);
  }
  return out;
}
function isClosed(w) { return w.nodes.length >= 4 && w.nodes[0] === w.nodes[w.nodes.length - 1]; }
function ring(w) {
  let pts = dedupe(wayPts(w));
  if (pts.length > 1) {
    const a = pts[0], b = pts[pts.length - 1];
    if (Math.abs(a[0] - b[0]) < 0.05 && Math.abs(a[1] - b[1]) < 0.05) pts.pop();
  }
  // Normalise winding: positive signed area in (x, z) plane.
  if (signedArea(pts) < 0) pts.reverse();
  return pts;
}
function signedArea(pts) {
  let s = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += (pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1]);
  return s / 2;
}
function centroid(pts) {
  let a = 0, cx = 0, cz = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const f = pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
    a += f; cx += (pts[j][0] + pts[i][0]) * f; cz += (pts[j][1] + pts[i][1]) * f;
  }
  if (Math.abs(a) < 1e-6) {
    const n = pts.length; return [pts.reduce((s, p) => s + p[0], 0) / n, pts.reduce((s, p) => s + p[1], 0) / n];
  }
  return [cx / (3 * a), cz / (3 * a)];
}
function hash32(n) { // deterministic integer hash
  let h = (n ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

// ---------------------------------------------------------------- names
const names = [];
const nameIdx = new Map();
function nameId(s) {
  if (typeof s !== 'string' || !s.trim()) return -1;
  const clean = s.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 80);
  if (!nameIdx.has(clean)) { nameIdx.set(clean, names.length); names.push(clean); }
  return nameIdx.get(clean);
}

// ---------------------------------------------------------------- roads
const ROAD_CLASSES = ['trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'service', 'track', 'path'];
const CLASS_WIDTH = { trunk: 14, primary: 12, secondary: 10, tertiary: 8.5, unclassified: 7, residential: 6, service: 4.5, track: 4, path: 2.5 };
const CLASS_ALIAS = {
  trunk_link: 'trunk', primary_link: 'primary', secondary_link: 'secondary', tertiary_link: 'tertiary',
  living_street: 'residential', road: 'unclassified', cycleway: 'path', footway: null, pedestrian: 'path',
  steps: null, construction: null, proposed: null, bridleway: null, corridor: null, platform: null,
};
const roads = [];
let skippedHighway = 0;
for (const w of ways) {
  const t = w.tags; if (!t || !t.highway) continue;
  let cls = t.highway in CLASS_ALIAS ? CLASS_ALIAS[t.highway] : t.highway;
  if (!cls || !ROAD_CLASSES.includes(cls)) { skippedHighway++; continue; }
  const pts = dedupe(wayPts(w));
  if (pts.length < 2) continue;
  let width = CLASS_WIDTH[cls];
  const lanes = parseInt(t.lanes, 10);
  if (Number.isFinite(lanes) && lanes > 0 && lanes < 8) width = Math.max(width, lanes * 3.5);
  if (t.highway.endsWith('_link')) width = Math.min(width, 7);
  const flags = (t.oneway === 'yes' || t.oneway === '1' || t.junction === 'roundabout' ? 1 : 0) | (t.bridge === 'yes' ? 2 : 0);
  roads.push([ROAD_CLASSES.indexOf(cls), width, nameId(t.name || t.ref), flags, flat(pts)]);
}

// ---------------------------------------------------------------- buildings
const BUILDING_KINDS = ['yes', 'residential', 'commercial', 'industrial', 'public', 'religious', 'landmark'];
function buildingKind(v) {
  if (['residential', 'house', 'apartments', 'detached', 'terrace'].includes(v)) return 1;
  if (['commercial', 'retail', 'shop', 'office', 'hotel'].includes(v)) return 2;
  if (['industrial', 'warehouse', 'shed', 'garage', 'garages'].includes(v)) return 3;
  if (['school', 'college', 'hospital', 'transportation', 'public', 'civic', 'government', 'university'].includes(v)) return 4;
  if (['temple', 'mosque', 'church', 'religious'].includes(v)) return 5;
  return 0;
}
const buildings = [];
const buildingById = new Map();
for (const w of ways) {
  const t = w.tags; if (!t || !t.building || !isClosed(w)) continue;
  const pts = ring(w);
  if (pts.length < 3) continue;
  const area = Math.abs(signedArea(pts));
  if (area < 4) continue;
  const kind = buildingKind(t.building);
  let h = null;
  const lv = parseFloat(t['building:levels']);
  const ht = parseFloat(t.height);
  if (Number.isFinite(ht) && ht > 1 && ht < 120) h = ht;
  else if (Number.isFinite(lv) && lv > 0 && lv < 40) h = lv * 3.2 + 0.6;
  else {
    // Derived from a hash of the OSM id, building type and footprint area.
    const r = (hash32(w.id) % 1000) / 1000;
    const big = Math.min(1, area / 1500);
    const base = kind === 3 ? 5 : kind === 4 ? 7 : kind === 2 ? 7.5 : 4.5;
    h = base + r * (kind === 1 ? 6 : 7) + big * 4;
  }
  const rec = [r1(h), kind, flat(pts)];
  buildingById.set(w.id, buildings.length);
  buildings.push(rec);
}

// ---------------------------------------------------------------- water
const water = [];     // polygons
const waterways = []; // [width, pts]
for (const w of ways) {
  const t = w.tags; if (!t) continue;
  if ((t.natural === 'water' || t.landuse === 'reservoir' || t.water) && isClosed(w)) {
    const pts = ring(w); if (pts.length >= 3) water.push(flat(pts));
  } else if (t.waterway && ['river', 'stream', 'canal', 'drain', 'ditch'].includes(t.waterway)) {
    const pts = dedupe(wayPts(w)); if (pts.length < 2) continue;
    const width = { river: 14, canal: 6, stream: 4, drain: 2.5, ditch: 2 }[t.waterway];
    waterways.push([width, flat(pts)]);
  }
}

// ---------------------------------------------------------------- parks / leisure
const PARK_KINDS = ['park', 'garden', 'playground', 'stadium', 'pitch', 'track'];
const parks = [];
const parkById = new Map();
for (const w of ways) {
  const t = w.tags; if (!t || !t.leisure || !isClosed(w)) continue;
  const k = PARK_KINDS.indexOf(t.leisure); if (k < 0) continue;
  const pts = ring(w); if (pts.length < 3) continue;
  parkById.set(w.id, parks.length);
  parks.push([k, flat(pts)]);
}

// ---------------------------------------------------------------- railway (railway=rail only)
const rail = [];
for (const w of ways) {
  const t = w.tags; if (!t || t.railway !== 'rail') continue;
  const pts = dedupe(wayPts(w)); if (pts.length >= 2) rail.push(flat(pts));
}

// ---------------------------------------------------------------- landmarks (curated whitelist)
// Each entry is matched by EXACT name plus a tag filter.  Positions come from
// the data only.  `label` is what the game shows.
const WANT = [
  { label: 'Ganj Golai', kind: 'golai', match: { type: 'way', name: 'Ganj Golai Market', tag: ['historic', 'monument'] } },
  { label: 'Jagdamba Temple Golai', kind: 'shrine', match: { type: 'node', name: 'Jagdamba Temple Golai', tag: ['amenity', 'place_of_worship'] } },
  { label: 'Siddheshwar Ratneshwar Mandir', kind: 'temple', match: { type: 'node', name: 'Siddheshwar Ratneshwar Mandir', tag: ['amenity', 'place_of_worship'] } },
  { label: 'Papvinash Mandir', kind: 'temple', match: { type: 'node', name: 'Papvinash Mandir', tag: ['amenity', 'place_of_worship'] } },
  { label: 'Latur Bus Stand', kind: 'busstand', match: { type: 'way', name: 'Latur Bus stand', tag: ['amenity', 'bus_station'] } },
  { label: 'Latur Railway Station', kind: 'station', match: { type: 'node', name: 'Latur Railway Station', tag: ['railway', 'station'] } },
  { label: 'Old Latur Railway Station', kind: 'osmbuilding', match: { type: 'way', name: 'Old Latur Railway Station', tag: ['building'] } },
  { label: 'Shivaji Chowk', kind: 'chowk', match: { type: 'node', name: 'Shivaji Chowk', tag: ['junction', 'yes'] } },
  { label: 'Mahatma Gandhi Chowk', kind: 'chowk', match: { type: 'node', name: 'Mahatma Gandhi Chowk', tag: ['historic', 'monument'] } },
  { label: 'Vivekanand Chowk', kind: 'chowk', match: { type: 'node', name: 'Vivekanand Chowk', tag: ['historic', 'monument'] } },
  { label: 'Ambedkar Chowk', kind: 'chowk', match: { type: 'node', name: 'Ambedkar Chowk', tag: ['historic', 'monument'] } },
  { label: 'Basveshwar Chowk', kind: 'chowk', match: { type: 'node', name: 'Basveshwar Chowk', tag: ['place', 'square'] } },
  { label: 'Rajiv Gandhi Chowk', kind: 'chowk', match: { type: 'node', name: 'Rajiv Gandhi Chowk' } },
  { label: 'Nana Nani Park', kind: 'park', match: { type: 'way', name: 'Nana Nani Park', tag: ['leisure', 'park'] } },
  { label: 'District Stadium', kind: 'stadium', match: { type: 'way', name: 'District Stadium', tag: ['leisure', 'stadium'] } },
  { label: 'Dayananda Colleges', kind: 'college', match: { type: 'node', name: 'Dayananda Colleges', tag: ['amenity', 'college'] } },
  { label: 'Rajarshi Shahu College', kind: 'osmbuilding', match: { type: 'way', name: 'Rajarshi Shahu College', tag: ['building'] } },
  { label: 'Government Medical College', kind: 'college', match: { type: 'node', name: 'Government Medical College', tag: ['amenity', 'college'] } },
  { label: 'Gul Market', kind: 'osmbuilding', match: { type: 'way', name: 'Gul Market', tag: ['amenity', 'marketplace'] } },
  { label: 'Fruit Market', kind: 'market', match: { type: 'node', name: 'Fruit Market', tag: ['amenity', 'marketplace'] } },
  // mosques mapped as buildings (decorated at their data position; optional)
  { label: 'Masjid Azam Gunj', kind: 'mosque', optional: true, match: { type: 'way', name: 'Masjid Azam Gunj', tag: ['building'] } },
  { label: 'Makkah Masjid', kind: 'mosque', optional: true, match: { type: 'way', name: 'Makkah Masjid', tag: ['building'] } },
];
const all = [...nodes.values(), ...ways];
const landmarks = [];
const report = [];
for (const want of WANT) {
  const m = want.match;
  const hits = all.filter((e) => e.type === m.type && e.tags && e.tags.name === m.name &&
    (!m.tag || (m.tag.length === 1 ? m.tag[0] in e.tags : e.tags[m.tag[0]] === m.tag[1])));
  if (hits.length === 0) { report.push([want.label, 'MISSING', '-', '']); continue; }
  const e = hits[0];
  const lm = { name: want.label, kind: want.kind, osm: `${e.type}/${e.id}` };
  let lat, lon;
  if (e.type === 'node') {
    [lm.x, lm.z] = project(e.lat, e.lon).map(r1);
    lat = e.lat; lon = e.lon;
  } else {
    const pts = ring(e);
    const c = centroid(pts);
    [lm.x, lm.z] = c.map(r1);
    lm.r = r1(Math.max(...pts.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1]))));
    if (want.kind === 'golai' || want.kind === 'busstand') lm.footprint = flat(pts);
    if (buildingById.has(e.id)) lm.building = buildingById.get(e.id);
    if (parkById.has(e.id)) lm.park = parkById.get(e.id);
    // lat/lon of the centroid via the mean of member nodes (for the direction check)
    const ns = e.nodes.map((id) => nodes.get(id)).filter(Boolean);
    lat = ns.reduce((s, n) => s + n.lat, 0) / ns.length; lon = ns.reduce((s, n) => s + n.lon, 0) / ns.length;
    lm._cx = pts.reduce((s, p) => s + p[0], 0) / pts.length; lm._cz = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  }
  lm._lat = lat; lm._lon = lon;
  landmarks.push(lm);
  report.push([want.label, 'found', lm.osm, `x=${lm.x} z=${lm.z}` + (hits.length > 1 ? ` (${hits.length} matches, used first)` : '')]);
}

// ---------------------------------------------------------------- named places (real shop / POI names)
// Whitelisted fields only: position, English name, optional Marathi name and a coarse kind.
const SHOP_KINDS = ['shop', 'food', 'sweets', 'clothes', 'bank', 'hotel', 'health', 'pharmacy', 'cinema', 'office', 'fuel', 'vehicle', 'edu', 'worship'];
function shopKind(t) {
  const a = t.amenity, s = t.shop;
  if (['restaurant', 'fast_food', 'cafe', 'food_court', 'ice_cream', 'bar'].includes(a)) return 'food';
  if (['bakery', 'confectionery', 'pastry'].includes(s)) return 'sweets';
  if (['clothes', 'fabric', 'tailor', 'shoes', 'boutique', 'jewelry', 'bag'].includes(s)) return 'clothes';
  if (['bank', 'atm', 'bureau_de_change'].includes(a)) return 'bank';
  if (['hotel', 'hostel', 'guest_house', 'motel'].includes(t.tourism)) return 'hotel';
  if (a === 'pharmacy' || s === 'chemist') return 'pharmacy';
  if (['hospital', 'clinic', 'doctors', 'dentist', 'blood_bank'].includes(a) || t.healthcare) return 'health';
  if (['cinema', 'theatre', 'events_venue'].includes(a)) return 'cinema';
  if (a === 'fuel') return 'fuel';
  if (['car', 'motorcycle', 'car_repair', 'tyres', 'caravan'].includes(s)) return 'vehicle';
  if (['school', 'college', 'university', 'kindergarten', 'library'].includes(a)) return 'edu';
  if (a === 'place_of_worship') return 'worship';
  if (t.office || ['post_office', 'police', 'townhall', 'courthouse'].includes(a)) return 'office';
  if (s || t.craft) return 'shop';
  return null; // marketplaces, bus stations etc. are covered by the curated landmarks
}
const shops = [];
{
  const seen = new Set();
  for (const e of all) {
    const t = e.tags; if (!t || typeof t.name !== 'string' || !t.name.trim()) continue;
    const kind = shopKind(t); if (!kind) continue;
    let x, z;
    if (e.type === 'node') [x, z] = project(e.lat, e.lon);
    else if (e.type === 'way' && isClosed(e)) { const pts = ring(e); if (pts.length < 3) continue; [x, z] = centroid(pts); }
    else continue;
    const key = `${t.name}|${Math.round(x / 20)}|${Math.round(z / 20)}`; // node + building pairs of the same place
    if (seen.has(key)) continue; seen.add(key);
    const mr = typeof t['name:mr'] === 'string' ? nameId(t['name:mr']) : -1;
    shops.push([r1(x), r1(z), nameId(t.name), SHOP_KINDS.indexOf(kind), mr]);
  }
}

// ---------------------------------------------------------------- orientation sanity checks
function compass(dNorth, dEast) { return (Math.atan2(dEast, dNorth) * 180 / Math.PI + 360) % 360; }
let orientationOk = true;
for (const lm of landmarks) {
  const dn = lm._lat - LAT0, de = (lm._lon - LON0) * Math.cos(LAT0 * D2R);
  if (Math.hypot(dn, de) < 2e-4) continue; // too close to origin to judge
  const fromLatLon = compass(dn, de);
  const fromXZ = lm._cx !== undefined ? compass(-lm._cz, lm._cx) : compass(-lm.z, lm.x); // north = -z, east = +x
  let diff = Math.abs(fromLatLon - fromXZ); diff = Math.min(diff, 360 - diff);
  if (diff > 3) { orientationOk = false; console.error(`ORIENTATION FAIL ${lm.name}: latlon ${fromLatLon.toFixed(1)} vs xz ${fromXZ.toFixed(1)}`); }
}
const rs = landmarks.find((l) => l.name === 'Latur Railway Station');
if (rs && !(rs.x < 0 && rs.z < 0)) { orientationOk = false; console.error('ORIENTATION FAIL: Railway station should be NW of Ganj Golai (x<0, z<0)'); }
const bc = landmarks.find((l) => l.name === 'Basveshwar Chowk');
if (bc && !(bc.z > 0)) { orientationOk = false; console.error('ORIENTATION FAIL: Basveshwar Chowk should be S of Ganj Golai (z>0)'); }
const vc = landmarks.find((l) => l.name === 'Vivekanand Chowk');
if (vc && !(vc.x > 0 && vc.z < 0)) { orientationOk = false; console.error('ORIENTATION FAIL: Vivekanand Chowk should be NE of Ganj Golai'); }
// Handedness: a triangle that is counter-clockwise on a north-up map
// (east=right, north=up) must be clockwise in (x, z) because z points down.
{
  const a = project(LAT0, LON0), b = project(LAT0, LON0 + 0.01), c = project(LAT0 + 0.01, LON0);
  const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (!(cross < 0)) { orientationOk = false; console.error('ORIENTATION FAIL: handedness'); }
}
if (!orientationOk) { console.error('Aborting bake: orientation checks failed'); process.exit(1); }
for (const lm of landmarks) { delete lm._lat; delete lm._lon; delete lm._cx; delete lm._cz; }

// ---------------------------------------------------------------- bounds
const bb = raw.bounds || null;
let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
for (const [x, z] of nodeXZ.values()) {
  if (x < minX) minX = x; if (x > maxX) maxX = x; if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
}
if (bb && Number.isFinite(bb.minlat)) {
  const [x0, z0] = project(bb.maxlat, bb.minlon), [x1, z1] = project(bb.minlat, bb.maxlon);
  minX = Math.max(minX, x0); minZ = Math.max(minZ, z0); maxX = Math.min(maxX, x1); maxZ = Math.min(maxZ, z1);
}
// Fall back to the documented bbox if the file has no bounds block.
{
  const [x0, z0] = project(18.430, 76.535), [x1, z1] = project(18.370, 76.615);
  minX = Math.max(Math.min(minX, x1), x0); maxX = Math.min(Math.max(maxX, x0), x1);
  minZ = Math.max(Math.min(minZ, z1), z0); maxZ = Math.min(Math.max(maxZ, z0), z1);
}

const out = {
  format: 'aapla-latur-map/1',
  attribution: '© OpenStreetMap contributors (ODbL)',
  origin: { name: 'Ganj Golai', osm: `node/${originNode.id}`, lat: LAT0, lon: LON0 },
  note: 'Units are metres. x = east, z = south (north is -z).',
  bounds: { minX: r1(minX), maxX: r1(maxX), minZ: r1(minZ), maxZ: r1(maxZ) },
  roadClasses: ROAD_CLASSES,
  buildingKinds: BUILDING_KINDS,
  parkKinds: PARK_KINDS,
  shopKinds: SHOP_KINDS,
  names,
  roads,      // [classIndex, width, nameIndex|-1, flags(1=oneway,2=bridge), [x,z,...]]
  buildings,  // [height, kindIndex, [x,z,...]]  (ring, CCW in x/z, not closed)
  water,      // [[x,z,...]]
  waterways,  // [width, [x,z,...]]
  parks,      // [kindIndex, [x,z,...]]
  rail,       // [[x,z,...]]
  landmarks,
  shops,      // [x, z, nameIndex, shopKindIndex, marathiNameIndex|-1]  real named places from OSM
};
mkdirSync(dirname(OUT), { recursive: true });
const json = JSON.stringify(out);
writeFileSync(OUT, json);

// ---------------------------------------------------------------- independent north-up reference SVG
// Drawn straight from raw lat/lon (x = lon, y = -lat), NOT from the projection,
// so it can be compared with the in-game top-down view.
{
  const lon0 = 76.535, lon1 = 76.615, lat0 = 18.370, lat1 = 18.430;
  const W = 1000, H = Math.round(W * ((lat1 - lat0) * MZ) / ((lon1 - lon0) * MX));
  const sx = (lon) => ((lon - lon0) / (lon1 - lon0) * W).toFixed(1);
  const sy = (lat) => ((lat1 - lat) / (lat1 - lat0) * H).toFixed(1);
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="100%" height="100%" fill="#f3ead8"/>`];
  const major = new Set(['trunk', 'primary', 'secondary', 'tertiary']);
  for (const w of ways) {
    const t = w.tags; if (!t || !t.highway) continue;
    const ns = w.nodes.map((id) => nodes.get(id)).filter(Boolean); if (ns.length < 2) continue;
    const isMajor = major.has(t.highway.replace('_link', ''));
    parts.push(`<polyline fill="none" stroke="${isMajor ? '#c0392b' : '#9a9a9a'}" stroke-width="${isMajor ? 2.2 : 0.6}" points="${ns.map((n) => sx(n.lon) + ',' + sy(n.lat)).join(' ')}"/>`);
  }
  for (const w of ways) {
    if (!w.tags || w.tags.railway !== 'rail') continue;
    const ns = w.nodes.map((id) => nodes.get(id)).filter(Boolean);
    parts.push(`<polyline fill="none" stroke="#222" stroke-width="2" stroke-dasharray="6 3" points="${ns.map((n) => sx(n.lon) + ',' + sy(n.lat)).join(' ')}"/>`);
  }
  for (const want of WANT) {
    const m = want.match;
    const e = all.find((q) => q.type === m.type && q.tags && q.tags.name === m.name);
    if (!e) continue;
    let lat, lon;
    if (e.type === 'node') { lat = e.lat; lon = e.lon; } else {
      const ns = e.nodes.map((id) => nodes.get(id)).filter(Boolean);
      lat = ns.reduce((s, n) => s + n.lat, 0) / ns.length; lon = ns.reduce((s, n) => s + n.lon, 0) / ns.length;
    }
    const esc = want.label.replace(/[&<>"]/g, '');
    parts.push(`<circle cx="${sx(lon)}" cy="${sy(lat)}" r="5" fill="#1565c0"/><text x="${+sx(lon) + 7}" y="${+sy(lat) + 4}" font-size="12" font-family="sans-serif" fill="#0d2a4d">${esc}</text>`);
  }
  parts.push(`<text x="${W - 30}" y="30" font-size="22" font-family="sans-serif" font-weight="bold">N↑</text></svg>`);
  mkdirSync(dirname(SVG_OUT), { recursive: true });
  writeFileSync(SVG_OUT, parts.join('\n'));
}

// ---------------------------------------------------------------- summary
console.log(`Origin: Ganj Golai node/${originNode.id} (${LAT0}, ${LON0})`);
console.log(`Bounds x ${r1(minX)}..${r1(maxX)}  z ${r1(minZ)}..${r1(maxZ)}  (${((maxX - minX) / 1000).toFixed(2)} km x ${((maxZ - minZ) / 1000).toFixed(2)} km)`);
console.log(`Roads ${roads.length} (skipped ${skippedHighway} non-drivable highway ways), buildings ${buildings.length}, water ${water.length}, waterways ${waterways.length}, parks ${parks.length}, rail ${rail.length}, shops ${shops.length}, names ${names.length}`);
console.log('Landmarks:');
for (const [label, status, id, info] of report) console.log(`  ${status.padEnd(7)} ${label.padEnd(30)} ${id.padEnd(16)} ${info}`);
console.log(`Orientation checks: ${orientationOk ? 'PASS' : 'FAIL'}`);
console.log(`Wrote ${OUT} (${(json.length / 1024).toFixed(0)} KB) and ${SVG_OUT}`);
