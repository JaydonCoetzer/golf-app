'use strict';
/* GPS map, distances to the green, and shot tracking.
   Satellite imagery: Esri World Imagery. Green outlines: OpenStreetMap (Overpass API), when the course is mapped.
   Greens you place yourself are saved per course on this phone. */

const CLUBS = [
  ['Dr', 'Driver'], ['3W', '3 wood'], ['5W', '5 wood'], ['Hy', 'Hybrid'], ['4i', '4 iron'], ['5i', '5 iron'], ['6i', '6 iron'],
  ['7i', '7 iron'], ['8i', '8 iron'], ['9i', '9 iron'], ['PW', 'Pitching wedge'], ['GW', 'Gap wedge'], ['SW', 'Sand wedge'],
  ['LW', 'Lob wedge'], ['Pt', 'Putter'],
];
const CLUB_NAME = Object.fromEntries(CLUBS);
const MISHITS = [['good', 'Good'], ['topped', 'Topped'], ['fat', 'Fat'], ['thin', 'Thin'], ['shank', 'Shank'], ['slice', 'Slice / push'], ['hook', 'Hook / pull']];
const LIES = [['tee', 'Tee'], ['fairway', 'Fairway'], ['rough', 'Rough'], ['sand', 'Bunker'], ['trouble', 'Trees / trouble'], ['green', 'Green']];
const LIE_NAME = Object.fromEntries(LIES);
const PENS = [['ob', 'Out of bounds'], ['water', 'Water'], ['drop', 'Lost / unplayable']];
const PEN_NAME = { ob: 'OB', water: 'Water', drop: 'Drop' };
/* Keep the hole's penalty counts in step with penalties tagged on tracked shots. */
function syncPens(h, force) {
  const s = h.shots || [];
  if (!force && !h.penSync) return;
  h.penSync = true;
  h.ob = s.filter(x => x.pen === 'ob').length; h.water = s.filter(x => x.pen === 'water').length; h.pen = s.filter(x => x.pen === 'drop').length;
}
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';

S.geo = load('gs.geo', {});
if (S.geo['parow golf club'] && !S.geo['parow golf course']) S.geo['parow golf course'] = S.geo['parow golf club'];
const saveGeo = () => save('gs.geo', S.geo);
const M = { map: null, layer: null, me: null, acc: null, watch: null, target: null, setFlag: false, club: 'Dr', wake: null, fittedMe: false, finding: false, lastShot: null };

/* ---------- geo maths ---------- */
function dist(a, b) {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (b[0] - a[0]) * r, dLng = (b[1] - a[1]) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
const centroid = poly => [sum(poly.map(p => p[0])) / poly.length, sum(poly.map(p => p[1])) / poly.length];
function inPoly(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [yi, xi] = poly[i], [yj, xj] = poly[j];
    if ((yi > p[0]) !== (yj > p[0]) && p[1] < ((xj - xi) * (p[0] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const toUnit = m => (S.settings.unit === 'yd' ? m / 0.9144 : m);
const fd = m => (m == null ? '–' : String(Math.round(toUnit(m))));
const zoneMetres = () => (S.settings.unit === 'yd' ? S.settings.zone * 0.9144 : S.settings.zone);

/* ---------- course geo store ---------- */
function geoKey() { const r = activeRound(); return ((r && r.course) || 'unnamed').trim().toLowerCase(); }
function courseGeo() { const k = geoKey(); return (S.geo[k] = S.geo[k] || { holes: {}, greens: [] }); }
/* Self-mapping: on a hole the course data doesn't cover, your tracked shots map it.
   Tee = your first marked shot; green = where you marked shots on the green (putts). Saved for next time. */
function learnHoleGeo(h) {
  const sh = (h.shots || []).filter(s => s.lat != null && (s.acc || 0) <= 20); if (!sh.length) return;
  const geo = courseGeo(), cur = geo.holes[h.n] || {}, upd = {};
  const on = sh.filter(s => s.lie === 'green' || s.club === 'Pt');
  if (!cur.c && on.length) upd.c = [on.reduce((a, s) => a + s.lat, 0) / on.length, on.reduce((a, s) => a + s.lng, 0) / on.length].map(v => Math.round(v * 1e5) / 1e5);
  const t = h.shots[0];
  if (!cur.tee && t && t.lie === 'tee' && (t.acc || 0) <= 20) upd.tee = [t.lat, t.lng];
  if (!Object.keys(upd).length) return;
  geo.holes[h.n] = Object.assign({}, cur, upd, { learned: true }); saveGeo();
  if (upd.c) toast(`Hole ${h.n} green saved from your shots`);
}
function holeGeo(n) { const g = courseGeo().holes[n]; return g && g.c ? g : null; }
function greenDistances(n) {
  const g = holeGeo(n), o = typeof originPt === 'function' ? originPt() : M.me; if (!g || !o) return null;
  const pin = typeof pinPt === 'function' ? pinPt(n) : g.c;
  const c = dist(o, pin || g.c);
  if (!g.poly) return { c };
  const ds = g.poly.map(p => dist(o, p));
  return { c, f: Math.min(...ds), b: Math.max(...ds) };
}

/* ---------- shots ---------- */
function shotDist(h, i) { const s = h.shots || []; return s[i + 1] ? dist([s[i].lat, s[i].lng], [s[i + 1].lat, s[i + 1].lng]) : null; }

function markShot() {
  if (!M.me) { toast('Waiting for GPS…'); return; }
  const h = curHole();
  h.shots = h.shots || [];
  const pos = [M.me[0], M.me[1]];
  const last = h.shots[h.shots.length - 1];
  if (last && last.at && Date.now() - last.at < 20000 && dist([last.lat, last.lng], pos) < 4 && !confirm('You marked a shot here a moment ago. Mark another one?')) return;
  const g0 = holeGeo(h.n);
  const lie = !h.shots.length ? 'tee' : M.club === 'Pt' || (g0 && g0.poly && inPoly(pos, g0.poly)) ? 'green' : null;
  h.shots.push({ lat: pos[0], lng: pos[1], club: M.club, acc: Math.round(M.acc || 0), bad: null, lie, pen: null, at: Date.now() });
  M.lastShot = h.shots.length - 1;
  // Scoring zone: the first time a marked ball is inside the zone, the shots taken so far = shots to reach the zone.
  const g = holeGeo(h.n);
  if (g && h.szir == null) {
    const idx = h.shots.length - 1;
    const firstIn = h.shots.findIndex(s => dist([s.lat, s.lng], g.c) <= zoneMetres());
    if (firstIn === idx) { h.szir = idx <= h.par - 2; toast(h.szir ? 'In the scoring zone in regulation ✓' : `In the zone in ${idx} shots`); }
  }
  // next club: on the green → putter, otherwise the club for what's left to the pin
  if (lie === 'green') M.club = 'Pt';
  else { const pin = typeof pinPt === 'function' ? pinPt(h.n) : g && g.c, left = pin ? dist(pos, pin) : null, rc = left != null ? recommendClub(left) : null;
    if (rc) M.club = rc.k; else if (M.club === 'Dr' || M.club === '3W') M.club = '7i'; }
  if (M.acc > 25) toast(`GPS is rough (±${fd(M.acc)}). Shot saved anyway`);
}

/* ---------- plays-like: wind + elevation (Open-Meteo, free, no key) ---------- */
const WX = { wind: null, at: 0, busy: false, meEl: null, meElPos: null, elBusy: false };
function bearing(a, b) {
  const r = Math.PI / 180, y = Math.sin((b[1] - a[1]) * r) * Math.cos(b[0] * r);
  const x = Math.cos(a[0] * r) * Math.sin(b[0] * r) - Math.sin(a[0] * r) * Math.cos(b[0] * r) * Math.cos((b[1] - a[1]) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
}
async function refreshWeather() {
  if (!M.me || WX.busy || Date.now() - WX.at < 10 * 60000) return;
  WX.busy = true;
  try {
    const j = await (await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${M.me[0].toFixed(4)}&longitude=${M.me[1].toFixed(4)}&current=wind_speed_10m,wind_direction_10m,wind_gusts_10m&wind_speed_unit=kmh`)).json();
    if (j.current) { WX.wind = { kmh: j.current.wind_speed_10m, gust: j.current.wind_gusts_10m, from: j.current.wind_direction_10m }; WX.at = Date.now(); }
  } catch (e) {}
  WX.busy = false; if (S.view === 'map') mapTop();
}
async function refreshElevation() {
  const g = holeGeo(curHole().n);
  if (!M.me || !g || WX.elBusy) return;
  const needMe = !WX.meElPos || dist(WX.meElPos, M.me) > 25;
  const needG = g.el == null;
  if (!needMe && !needG) return;
  WX.elBusy = true;
  try {
    const pts = [M.me, g.c];
    const j = await (await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${pts.map(p => p[0].toFixed(5)).join(',')}&longitude=${pts.map(p => p[1].toFixed(5)).join(',')}`)).json();
    if (j.elevation && j.elevation.length === 2) { WX.meEl = j.elevation[0]; WX.meElPos = [...M.me]; g.el = j.elevation[1]; saveGeo(); }
  } catch (e) {}
  WX.elBusy = false; if (S.view === 'map') mapTop();
}
/* Rule of thumb: ~1% longer per mph of headwind, ~0.5% shorter per mph of tailwind, plus 1 m per m of rise. */
function playsLike(from, to) {
  const d = dist(from, to);
  let adj = d, parts = [];
  const g = holeGeo(curHole().n);
  if (WX.wind && WX.wind.kmh > 3) {
    const head = (WX.wind.kmh / 1.609) * Math.cos(((WX.wind.from - bearing(from, to)) * Math.PI) / 180);
    adj += d * (head > 0 ? 0.01 : 0.005) * head;
  }
  if (WX.meEl != null && g && g.el != null && to === g.c) { const rise = g.el - WX.meEl; adj += rise; if (Math.abs(rise) >= 2) parts.push(`${rise > 0 ? 'up' : 'down'}hill ${fd(Math.abs(rise))}`); }
  return { d: adj, parts };
}
function windText(to) {
  if (!WX.wind || !M.me) return '';
  const rel = ((WX.wind.from - bearing(M.me, to)) + 360) % 360;
  const dir = rel < 30 || rel > 330 ? 'into you' : rel > 150 && rel < 210 ? 'behind you' : rel < 180 ? 'from the right' : 'from the left';
  return `Wind ${Math.round(WX.wind.kmh)} km/h ${WX.wind.kmh > 3 ? dir : ''}`;
}

/* ---------- my club distances (tracked shots, else what I typed in More) ---------- */
function bagDistances() {
  const { by } = clubStats(S.rounds);
  const out = [];
  for (const [k] of CLUBS) {
    if (k === 'Pt') continue;
    const b = by[k], set = b && (b.good.length >= 3 ? b.good : null);
    let d = null;
    if (set) { const srt = [...set].sort((x, y) => x - y); d = srt[Math.floor(srt.length / 2)]; }
    else if (S.settings.bag && Number(S.settings.bag[k]) > 0) d = S.settings.unit === 'yd' ? Number(S.settings.bag[k]) * 0.9144 : Number(S.settings.bag[k]);
    if (d) out.push({ k, d });
  }
  return out.sort((a, b) => a.d - b.d);
}
function recommendClub(m) {
  const bag = bagDistances(); if (!bag.length || m < 15) return null;
  return bag.find(c => c.d >= m * 0.97) || bag[bag.length - 1];
}

/* ---------- hazards ahead (from OpenStreetMap bunkers / water) ---------- */
function hazardsAhead() {
  const h = curHole(), g = holeGeo(h.n);
  return M.me && g ? hazardsBetween(M.me, g.c, courseGeo().hazards || []) : [];
}
/* Bunkers / water within 40 m either side of the line from `from` to `to`: distance to reach and to carry each. */
function hazardsBetween(from, to, hz, max = 3) {
  if (!hz.length) return [];
  const lat0 = from[0], k = Math.cos(lat0 * Math.PI / 180) * 111320;
  const xy = p => [(p[1] - from[1]) * k, (p[0] - lat0) * 110540];
  const G = xy(to), L = Math.hypot(G[0], G[1]); if (L < 30) return [];
  const ux = G[0] / L, uy = G[1] / L;
  const out = [];
  for (const z of hz) {
    let near = 1e9, far = -1e9, side = 0, hit = false;
    for (const p of z.poly) {
      const [x, y] = xy(p); const along = x * ux + y * uy, cross = x * uy - y * ux;
      if (along > 0 && along < L + 15 && Math.abs(cross) < 40) { hit = true; near = Math.min(near, along); far = Math.max(far, along); side += cross; }
    }
    if (hit && far - near > 2) out.push({ t: z.t, near, far, side: Math.abs(side) < 5 * z.poly.length ? 'middle' : side > 0 ? 'right' : 'left' });
  }
  return out.sort((a, b) => a.near - b.near).slice(0, max);
}

/* ---------- Leaflet loading ---------- */
let leafletP = null;
function loadLeaflet() {
  if (window.L) return Promise.resolve();
  if (leafletP) return leafletP;
  leafletP = new Promise((res, rej) => {
    const css = document.createElement('link'); css.rel = 'stylesheet';
    css.href = 'vendor/leaflet/leaflet.css'; document.head.appendChild(css);
    const s = document.createElement('script'); s.src = 'vendor/leaflet/leaflet.js';
    s.onload = res; s.onerror = () => { leafletP = null; rej(new Error('offline')); }; document.head.appendChild(s);
  });
  return leafletP;
}

/* ---------- lifecycle ---------- */
function renderMap() {
  const r = activeRound();
  if (!r) { S.view = 'home'; return render(); }
  if (!$('#mapWrap')) {
    $('#main').innerHTML = `<div id="mapWrap"><div id="mapRot"><div id="map"><div class="empty" style="color:#ccc">Loading map…</div></div></div><div class="rot-attr">Imagery © Esri, Maxar, Earthstar Geographics · Course © OpenStreetMap</div>
      <div id="mapLeft" class="mp"></div><div id="mapRight" class="mp"></div>
      <div id="mapChips"></div>
      <div id="mapFab"></div>
      <div id="mapBar"></div>
      <div id="mapFabL"></div><div id="aimCard"></div>
      <div id="mapSheet"></div><div id="mapTour"></div></div>`;
    initMap();
  }
  mapOverlays(); drawMap(); refreshElevation();
}
function initMap() {
  M.fittedMe = false;
  startGps();
  keepAwake();
  loadLeaflet().then(() => {
    if (S.view !== 'map' || !$('#map')) return;
    $('#map').innerHTML = '';
    rotPrepare();
    M.map = L.map('map', { zoomControl: false, attributionControl: false, dragging: false, touchZoom: false, doubleClickZoom: false, scrollWheelZoom: false, boxZoom: false, keyboard: false, zoomSnap: 0, maxZoom: 21 }).setView([-33.9, 18.6], 15);
    L.tileLayer(ESRI, { maxZoom: 21, maxNativeZoom: 19, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics · Greens © OpenStreetMap' }).addTo(M.map);
    M.layer = L.layerGroup().addTo(M.map);
    fitHole();
    drawMap();
    mapOverlays();
    autoFind();
  }).catch(() => { $('#map').innerHTML = '<div class="empty" style="color:#ccc">The map needs internet. Shot marking still works.</div>'; });
}
function stopMap() {
  if (M.watch != null) { navigator.geolocation.clearWatch(M.watch); M.watch = null; }
  if (M.wake) { M.wake.release().catch(() => {}); M.wake = null; }
  if (M.map) { try { M.map.stop(); M.map.off(); M.map.remove(); } catch (e) {} M.map = null; M.layer = null; }
  M.target = null; M.setFlag = false; M.sheet = null;
}
function startGps() {
  if (!navigator.geolocation) { toast('This phone has no GPS access in the browser'); return; }
  if (M.watch != null) return;
  M.watch = navigator.geolocation.watchPosition(p => {
    M.me = [p.coords.latitude, p.coords.longitude]; M.acc = p.coords.accuracy;
    if (S.view !== 'map') return;
    if (!M.fittedMe) { M.fittedMe = true; fitHole(); autoFind(); }
    else if (typeof rotFollow === 'function') rotFollow();
    refreshWeather(); refreshElevation();
    mapTop(); drawMap();
  }, err => {
    toast(err.code === 1 ? 'Allow location access to see distances' : 'No GPS signal yet');
  }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
}
async function keepAwake() {
  try { if ('wakeLock' in navigator && !M.wake) M.wake = await navigator.wakeLock.request('screen'); } catch (e) {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.view === 'map') { M.wake = null; keepAwake(); } });

function fitHole() {
  if (!M.map) return;
  const h = curHole(), g = holeGeo(h.n);
  const pts = [];
  if (g) { pts.push(g.c); if (g.tee) pts.push(g.tee); }
  if (M.me && (!g || dist(M.me, g.c) < 700)) pts.push(M.me);
  if (pts.length > 1) M.map.fitBounds(pts, { padding: [70, 40], maxZoom: 19, animate: false });
  else if (pts.length === 1) M.map.setView(pts[0], g ? 18 : 17, { animate: false });
  else if (courseGeo().center) M.map.setView(courseGeo().center, 16, { animate: false });
}

/* ---------- drawing ---------- */
function drawMap() {
  if (!M.map || !M.layer) return;
  const h = curHole(), g = holeGeo(h.n), geo = courseGeo();
  M.layer.clearLayers();
  if (M.setFlag) for (const gr of geo.greens) L.polygon(gr.poly, { color: '#ffd54a', weight: 2, fillOpacity: 0.15 }).addTo(M.layer);
  for (const z of geo.hazards || []) if (!g || dist(z.poly[0], g.c) < 600) L.polygon(z.poly, { color: z.t === 'water' ? '#4aa8ff' : '#f3dfa2', weight: 1, fillOpacity: 0.12, interactive: false }).addTo(M.layer);
  if (g && g.poly) L.polygon(g.poly, { color: '#fff', weight: 2, fillOpacity: 0.1 }).addTo(M.layer);
  const O = originPt();
  if (O && !M.setFlag && !M.setPin && !M.setTee) {
    const toG = g ? dist(O, g.c) : 280;
    const step = S.settings.unit === 'yd' ? 0.9144 : 1;
    for (const r of [50, 100, 150, 200, 250]) {
      const rm = r * step; if (rm > toG + 10) break;
      const aimD = typeof aimPt === 'function' && aimPt() ? dist(O, aimPt()) : null, skipLbl = aimD != null && Math.abs(aimD - rm) < 28;
      L.circle(O, { radius: rm, color: '#fff', weight: 1, opacity: 0.45, fill: false, dashArray: '3 6', interactive: false }).addTo(M.layer);
      if (!skipLbl) L.circleMarker(g ? ringLabelPt(O, pinPt(h.n) || g.c, rm) : [O[0] + rm / 110540, O[1]], { radius: 0, opacity: 0, interactive: false })
        .bindTooltip(String(r), { permanent: true, direction: 'center', className: 'arclbl' }).addTo(M.layer);
    }
  }
  if (g) L.circleMarker(g.c, { radius: 9, color: '#fff', weight: 3, fillColor: '#e2a521', fillOpacity: 1 }).addTo(M.layer);
  (h.shots || []).forEach((s, i, arr) => {
    const p = [s.lat, s.lng];
    if (arr[i + 1]) L.polyline([p, [arr[i + 1].lat, arr[i + 1].lng]], { color: '#fff', weight: 2, opacity: 0.8 }).addTo(M.layer);
    L.circleMarker(p, { radius: 7, color: '#0e5a3a', weight: 2, fillColor: '#fff', fillOpacity: 1 })
      .bindTooltip(String(i + 1), { permanent: true, direction: 'center', className: 'shotnum' }).addTo(M.layer);
  });
  if ((M.setTee || !usingGps()) && g && g.tee) L.circleMarker(g.tee, { radius: 7, color: '#fff', weight: 2, fillColor: '#16181d', fillOpacity: 1 }).bindTooltip('Tee', { permanent: true, direction: 'bottom', className: 'arclbl' }).addTo(M.layer);
  if (M.me) {
    if (M.acc && M.acc < 80) L.circle(M.me, { radius: M.acc, color: '#3d8bfd', weight: 1, fillOpacity: 0.12 }).addTo(M.layer);
    L.circleMarker(M.me, { radius: 8, color: '#fff', weight: 3, fillColor: '#3d8bfd', fillOpacity: 1 }).addTo(M.layer);
  }
  drawAim();
}
function mapTop() { mapOverlays(); }
function mapOverlays() {
  if (!$('#mapLeft')) return;
  const r = activeRound(), h = curHole(), g = holeGeo(h.n), u = S.settings.unit;
  const d = greenDistances(h.n);
  const given = hasHcp(r) ? shotsGiven(r.hcp, h.si) : 0;

  // left: hole info + tools
  $('#mapLeft').innerHTML = `
    <div class="mp-k">Hole</div><div class="mp-v">${h.n}</div>
    <div class="mp-k">Par</div><div class="mp-v">${h.par}</div>
    ${h.len ? `<div class="mp-k">Length</div><div class="mp-s">${fd(h.len)}</div>` : ''}
    ${h.si ? `<div class="mp-k">SI</div><div class="mp-v">${h.si}${given ? `<span class="dots">${'•'.repeat(given)}</span>` : ''}</div>` : ''}
    <button class="mp-btn" data-act="sheet" data-v="shots">⛳<span>Shots${(h.shots || []).length ? ' ' + h.shots.length : ''}</span></button>
    <button class="mp-btn" data-act="sheet" data-v="insights">📈<span>Insights</span></button>
    <button class="mp-btn" data-act="sheet" data-v="hazards">⚠︎<span>Hazards</span></button>`;

  // right: distances + plays like
  let pl = null, rec = null, rel = null, rise = null;
  const O = originPt(), pin = pinPt(h.n), hasPin = !!(r.pins && r.pins[h.n]);
  if (g && O) {
    pl = playsLike(O, pin); rec = aimClub();
    if (WX.wind) rel = ((WX.wind.from + 180 - bearing(O, pin)) + 360) % 360;
    if (WX.meEl != null && g.el != null && usingGps()) rise = g.el - WX.meEl;
  }
  $('#mapRight').innerHTML = `
    <div class="mp-k">Back</div><div class="mp-s">${d && d.b != null ? fd(d.b) : '––'}</div>
    <div class="mp-big">${d ? fd(d.c) : '––'}</div><div class="mp-k mp-pinlbl">${hasPin ? '⚑ to pin' : 'middle'}</div>
    <div class="mp-k">Front</div><div class="mp-s">${d && d.f != null ? fd(d.f) : '––'}</div>
    <hr>
    <div class="mp-k">Plays like</div><div class="mp-s">${pl ? fd(pl.d) : '––'}</div>
    <div class="mp-k">Wind</div><div class="mp-s">${WX.wind ? `<span class="warrow" style="transform:rotate(${rel ?? 0}deg)">↑</span>${Math.round(WX.wind.kmh)}<small>km/h</small>` : '––'}</div>
    <div class="mp-k">Elevation</div><div class="mp-s">${rise != null ? (rise >= 0 ? '+' : '−') + fd(Math.abs(rise)) : '––'}</div>
    ${rec ? `<div class="mp-club">${esc(rec.k)}</div>` : ''}`;

  // chips: messages above the bottom bar
  const chips = [];
  if (M.setFlag) chips.push(`Tap the middle of the green for hole ${h.n}${courseGeo().greens.length ? ' (or a yellow outline)' : ''} <button class="mt-x" data-act="toggleFlag">✕</button>`);
  else if (!g) chips.push(`No green saved for hole ${h.n}. <button class="chipbtn" data-act="toggleFlag">Set green</button>`);
  if (M.setPin) chips.push(`Tap where the pin is today on hole ${h.n}${hasPin ? ' <button class="chipbtn" data-act="clearPin">Use middle</button>' : ''} <button class="mt-x" data-act="setPinMode">✕</button>`);
  if (M.setTee) chips.push(`Tap where you're teeing off on hole ${h.n} <button class="mt-x" data-act="setTeeMode">✕</button>`);
  if (!M.me) chips.push(g && g.tee ? 'No GPS yet: distances are from the tee' : 'Finding your GPS position…');
  else if (g && !usingGps()) chips.push(g.tee ? 'Not on this hole: distances are from the tee' : '⚠︎ You don\'t seem to be on this hole');
  const note = (courseGeo().notes || {})[h.n];
  if (note && !M.setFlag && !M.setPin && !M.setTee) chips.push('📝 ' + esc(note));
  { const nh = r.holes[S.hole + 1], ng = nh && holeGeo(nh.n);
    if (M.me && h.done && h.score != null && ng && ng.tee && dist(M.me, ng.tee) < 40) chips.push(`On hole ${nh.n}'s tee? <button class="chipbtn" data-act="mapNext">Go to hole ${nh.n}</button>`); }
  $('#mapChips').innerHTML = chips.map(c => `<div class="mchip">${c}</div>`).join('');

  // floating buttons
  $('#mapFab').innerHTML = `
    <button class="fab sm" data-act="recenter" aria-label="Centre on hole">⌖</button>
    ${S.settings.track !== false ? `<button class="fab mark" data-act="markShot" ${M.me ? '' : 'disabled'}><b>📍 Mark</b><small>${esc(M.club)}</small></button>` : ''}`;
  $('#mapFabL').innerHTML = aimFabsLeft();
  placeFabsLeft();
  $('#aimCard').innerHTML = aimCardHtml();

  // bottom bar
  const A = aggregate([r]), hs = playedHoles(r), tp = A.strokes - A.par;
  $('#mapBar').innerHTML = `
    <button class="mb-menu" data-act="sheet" data-v="menu" aria-label="Menu">☰</button>
    <button class="mb-arrow" data-act="mapPrev" ${S.hole === 0 ? 'disabled' : ''} aria-label="Previous hole">‹</button>
    <button class="mb-score" data-act="sheet" data-v="score"><span class="mb-tp">${hs.length ? toPar(tp) : 'E'}</span><span>${h.done && h.score != null ? `Hole ${h.n}: ${h.score}` : 'Enter score'}</span></button>
    <button class="mb-arrow" data-act="mapNext" ${S.hole >= r.holes.length - 1 ? 'disabled' : ''} aria-label="Next hole">›</button>
    <button class="mb-menu" data-act="sheet" data-v="shots" aria-label="Shots">⛳</button>`;

  // sheet
  $('#mapSheet').className = M.sheet ? 'open' : '';
  $('#mapSheet').innerHTML = M.sheet ? `<div class="sheet-bg" data-act="sheet" data-v=""></div><div class="sheet ${M.sheetShown === M.sheet ? 'noanim' : ''}">${sheetHtml()}</div>` : '';
  M.sheetShown = M.sheet;
  paintTour();
  if (M.tour == null && !S.settings.mapTour && M.map && !M.tourShown) { M.tourShown = true; setTimeout(() => { if (S.view === 'map' && M.tour == null) { M.tour = 0; paintTour(); } }, 900); }
}
function onMapClick(e) {
  const p = [e.latlng.lat, e.latlng.lng];
  if (M.setPin) { const r = activeRound(), n = curHole().n; r.pins = r.pins || {}; r.pins[n] = p;
    // hole has no mapped green: remember this as the green for next time
    const geo = courseGeo(); if (!(geo.holes[n] && geo.holes[n].c)) { geo.holes[n] = Object.assign({}, geo.holes[n], { c: p, manual: true }); saveGeo(); }
    M.setPin = false; M.aim = null; persist(); toast('Pin set'); render(); return; }
  if (M.setTee) { const geo = courseGeo(), n = curHole().n; geo.holes[n] = Object.assign({}, geo.holes[n], { tee: p, manualTee: true }); M.setTee = false; M.aim = null; saveGeo(); toast('Tee set'); render(); return; }
  if (M.setFlag) {
    const geo = courseGeo(), n = curHole().n;
    const gr = geo.greens.find(x => inPoly(p, x.poly));
    geo.holes[n] = Object.assign({}, geo.holes[n] && { tee: geo.holes[n].tee }, gr ? { c: gr.c, poly: gr.poly } : { c: p }, { manual: true });
    M.setFlag = false; saveGeo(); toast(`Green saved for hole ${n}`);
  } else {
    M.aim = p;
  }
  render();
}

/* ---------- auto-find greens from OpenStreetMap ---------- */
async function geocodeCourse() {
  const geo = courseGeo(); if (geo.center) return geo.center;
  const r = activeRound(); if (!r || !r.course) return null;
  try {
    const res = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&q=' + encodeURIComponent(r.course));
    const j = await res.json();
    if (j[0]) { geo.center = [Number(j[0].lat), Number(j[0].lon)]; saveGeo(); return geo.center; }
  } catch (e) {}
  return null;
}
async function autoFind(force) {
  const geo = courseGeo();
  if (M.finding || (!force && geo.tried && geo.hz)) return;
  const center = (M.me && (!geo.center || dist(M.me, geo.center) < 3000)) ? M.me : await geocodeCourse();
  if (!center) { if (force) toast('Could not find the course. Set greens by hand.'); return; }
  M.finding = true;
  if (M.map && !Object.keys(geo.holes).length) M.map.setView(center, 16, { animate: false });
  try {
    const q = `[out:json][timeout:25];(way["golf"="green"](around:2500,${center[0]},${center[1]});way["golf"="hole"](around:2500,${center[0]},${center[1]});way["golf"="bunker"](around:2500,${center[0]},${center[1]});way["natural"="water"](around:2500,${center[0]},${center[1]});way["golf"~"water_hazard|lateral_water_hazard"](around:2500,${center[0]},${center[1]}););out geom;`;
    const res = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    const j = await res.json();
    const greens = j.elements.filter(e => e.tags && e.tags.golf === 'green' && e.geometry && e.geometry.length > 2)
      .map(e => { const poly = e.geometry.map(p => [p.lat, p.lon]); return { poly, c: centroid(poly) }; });
    geo.greens = greens;
    geo.hazards = j.elements.filter(e => e.tags && e.geometry && e.geometry.length > 2 && (e.tags.golf === 'bunker' || e.tags.natural === 'water' || /water_hazard/.test(e.tags.golf || '')))
      .map(e => ({ t: e.tags.golf === 'bunker' ? 'bunker' : 'water', poly: e.geometry.map(p => [p.lat, p.lon]) })).slice(0, 400);
    geo.hz = true;
    let n = 0;
    for (const e of j.elements) {
      if (!e.tags || e.tags.golf !== 'hole' || !e.geometry || e.geometry.length < 2) continue;
      const num = parseInt(e.tags.ref, 10); if (!num) continue;
      if (geo.holes[num] && geo.holes[num].manual) continue;
      const end = [e.geometry[e.geometry.length - 1].lat, e.geometry[e.geometry.length - 1].lon];
      let best = null, bd = 1e9;
      for (const g of greens) { const d = inPoly(end, g.poly) ? 0 : dist(end, g.c); if (d < bd) { bd = d; best = g; } }
      geo.holes[num] = Object.assign(best && bd < 60 ? { c: best.c, poly: best.poly } : { c: end }, { tee: [e.geometry[0].lat, e.geometry[0].lon] });
      n++;
    }
    geo.tried = true; saveGeo();
    if (n) toast(`Found ${n} holes from map data`);
    else if (greens.length) toast(`Found ${greens.length} greens. Tap Set green to assign them`);
    else if (force) toast('No map data for this course. Set greens by hand');
    if (S.view === 'map') { fitHole(); render(); }
  } catch (e) { if (force) toast('Could not reach map data. Try again with signal'); }
  M.finding = false;
}

/* ---------- bottom sheets ---------- */
function sheetHtml() {
  const r = activeRound(), h = curHole(), shots = h.shots || [], u = S.settings.unit;
  const head = t => `<div class="sheet-h"><b>${t}</b><button class="mt-x dark" data-act="sheet" data-v="">✕</button></div>`;
  if (M.sheet === 'score') {
    const pv = h.score == null ? { ...h, score: h.par, putts: 2 } : h;
    const lo = Math.max(1, h.par - 2), scores = Array.from({ length: 6 }, (_, i) => lo + i);
    if (pv.score > scores[5]) scores[5] = pv.score;
    const putts = [0, 1, 2, 3, 4]; if ((pv.putts ?? 0) > 4) putts[4] = pv.putts;
    const lastHole = S.hole >= r.holes.length - 1;
    const others = r.players || [], who = others.find(pl => pl.id === M.who);
    const whoChips = others.length ? `<div class="chips" style="margin-bottom:10px"><button data-act="who" data-v="" class="${who ? '' : 'on'}">${esc(myName())}${h.done && h.score != null ? ' · ' + h.score : ''}</button>${others.map(pl => `<button data-act="who" data-v="${pl.id}" class="${who === pl ? 'on' : ''}">${esc(pl.name)}${pScore(h, pl.id) != null ? ' · ' + pScore(h, pl.id) : ''}</button>`).join('')}</div>` : '';
    if (who) {
      const o = (h.others || {})[who.id] || {}, given = shotsGiven(who.hcp, h.si);
      const sc2 = scores.slice(); if (o.score > sc2[5]) sc2[5] = o.score;
      return head(`Hole ${h.n}`) + whoChips + `
        <div class="qs-tags"><span>Par ${h.par}</span>${h.si ? `<span>SI ${h.si}</span>` : ''}${given ? `<span>gets ${given} shot${given > 1 ? 's' : ''}</span>` : ''}${o.score != null ? `<span>${pPoints(h, who)} pts</span>` : ''}</div>
        <div class="qs-row"><b>Score</b><div>${sc2.map(v => `<button data-act="oScore" data-v="${v}" class="qs-b ${scoreClass(v - h.par)} ${o.score === v ? 'on' : ''}">${v}</button>`).join('')}<button data-act="oScoreUp" class="qs-b">+</button></div></div>
        <div class="qs-row"><b>Putts</b><div>${[0, 1, 2, 3, 4].map(v => `<button data-act="oPutts" data-v="${v}" class="qs-b ${o.putts === v ? 'on' : ''}">${v}</button>`).join('')}</div></div>
        ${gameLine(r) ? `<div class="sub" style="margin-top:8px">${gameLine(r)}</div>` : ''}
        <button class="btn primary block" style="margin-top:14px;font-size:18px" data-act="finishHoleMap">⚑ ${lastHole ? 'Finish round' : 'Finish hole'}</button>`;
    }
    return head(`Hole ${h.n}`) + whoChips + `
      <div class="qs-tags"><span>Par ${h.par}</span>${h.si ? `<span>SI ${h.si}</span>` : ''}${h.len ? `<span>${fd(h.len)} ${u}</span>` : ''}${hasHcp(r) ? `<span>${points(r, pv)} pts</span>` : ''}${shots.length ? `<span>${shots.length} shots tracked</span>` : ''}</div>
      <div class="qs-row"><b>Score</b><div>${scores.map(v => `<button data-act="setScore" data-v="${v}" class="qs-b ${scoreClass(v - h.par)} ${pv.score === v ? 'on' : ''}">${v}</button>`).join('')}<button data-act="score" data-v="1" class="qs-b">+</button></div></div>
      <div class="qs-row"><b>Putts</b><div>${putts.map(v => `<button data-act="setPutts" data-v="${v}" class="qs-b ${pv.putts === v ? 'on' : ''}">${v}</button>`).join('')}</div></div>
      ${h.par > 3 ? `<div class="field-title" style="margin-top:10px"><span>Tee shot</span></div>${seg('fw', [['left', '← Left', 'warn'], ['hit', 'Fairway ✓'], ['right', 'Right →', 'warn'], ['short', 'Short', 'warn']], h.fw)}` : ''}
      <div class="field-title" style="margin-top:10px"><span>In scoring zone (${esc(zoneLabel())}) in ${h.par - 2} shot${h.par === 3 ? '' : 's'}?</span></div>
      ${seg('szir', [['true', 'Yes ✓'], ['false', 'No', 'bad']], h.szir)}
      <button class="btn primary block" style="margin-top:14px;font-size:18px" data-act="finishHoleMap">⚑ ${lastHole ? 'Finish round' : 'Finish hole'}</button>
      <button class="btn block sm" style="margin-top:8px" data-act="enterScore">More stats: up & down, bunker, penalties ›</button>`;
  }
  if (M.sheet === 'hazards') {
    const hz = hazardsAhead();
    return head(`Hole ${h.n} hazards`) + (hz.length ? hz.map(z => `<div class="shot"><span class="n">${z.t === 'water' ? '💧' : '⛱'}</span><b>${z.t === 'water' ? 'Water' : 'Bunker'} ${z.side}</b><span class="sub" style="margin-left:auto">${fd(z.near)} reach · <b>${fd(z.far)}</b> carry</span></div>`).join('')
      : `<div class="sub">${!M.me ? 'Waiting for GPS…' : !holeGeo(h.n) ? 'Set the green for this hole first.' : (courseGeo().hazards || []).length ? 'No bunkers or water between you and the green.' : 'No hazard map data for this course. Tap anywhere on the map to measure to a bunker or water.'}</div>`)
      + `<button class="btn block sm" style="margin-top:12px" data-act="findGreens">${M.finding ? 'Searching…' : 'Reload map data'}</button>`;
  }
  if (M.sheet === 'insights') return insightsSheet();
  if (M.sheet === 'aimclub') return aimClubSheet();
  if (M.sheet === 'menu') {
    return head(esc(r.course || 'Round')) + `<div class="stack">
      <button class="btn block" data-act="enterScore">Enter score for hole ${h.n}</button>
      <button class="btn block" data-act="openRound" data-v="${r.id}">Full scorecard</button>
      <button class="btn block" data-act="toggleFlag">Set green for hole ${h.n}</button>
      <button class="btn block" data-act="tourStart">Map tour: how it works</button>
      <button class="btn block" data-act="findGreens">${M.finding ? 'Searching…' : 'Find greens from map data'}</button>
      ${holeGeo(h.n) ? `<button class="btn block danger" data-act="clearGreen">Remove saved green for hole ${h.n}</button>` : ''}
      <div class="grid2"><button class="btn" data-act="exitRound">Pause & exit</button><button class="btn danger" data-act="endRound" data-v="${r.id}">End round</button></div>
      <button class="btn block sm danger" data-act="deleteRound" data-v="${r.id}">Delete this round</button></div>`;
  }
  const last = shots.length ? shots.length - 1 : null;
  return head(`Shots · hole ${h.n}`) + `
    <div class="clubs">${bagList().map(([k]) => `<button data-act="pickClub" data-v="${k}" class="${M.club === k ? 'on' : ''}">${k}</button>`).join('')}</div>
    <button class="btn primary block" style="margin-top:10px" data-act="markShot" ${M.me ? '' : 'disabled'}>📍 Mark ball here · ${esc(CLUB_NAME[M.club])}</button>
    <div class="sub" style="margin-top:6px">Stand at your ball and tap before each shot. On the green, mark with Putter so your approach is measured.</div>
    ${last != null ? `<div class="field-title" style="margin-top:12px"><span>How was shot ${last + 1}?</span></div>
      <div class="chips">${MISHITS.map(([k, l]) => `<button data-act="badShot" data-v="${k}" class="${shots[last].bad === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="field-title" style="margin-top:10px"><span>Hit from</span></div>
      <div class="chips">${LIES.map(([k, l]) => `<button data-act="shotLie" data-v="${k}" class="${shots[last].lie === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="field-title" style="margin-top:10px"><span>Penalty on this shot?</span></div>
      <div class="chips">${PENS.map(([k, l]) => `<button data-act="shotPen" data-v="${k}" class="${shots[last].pen === k ? 'on' : ''}">${l}</button>`).join('')}</div>` : ''}
    ${shots.map((s, i) => { const d = shotDist(h, i);
      return `<div class="shot"><span class="n">${i + 1}</span><b>${esc(CLUB_NAME[s.club] || s.club)}</b>
        <span class="sub">${d != null ? fd(d) + ' ' + u : i === last ? 'mark next ball to measure' : ''}${s.bad && s.bad !== 'good' ? ' · ' + s.bad : ''}${s.pen ? ' · ' + PEN_NAME[s.pen] : ''}</span>
        <button class="x" data-act="delShot" data-v="${i}" aria-label="Delete shot">✕</button></div>`; }).join('')}`;
}

/* ---------- club stats ---------- */
function clubStats(rounds) {
  const by = {};
  const bad = {};
  for (const r of rounds) for (const h of r.holes) {
    const s = h.shots || [];
    s.forEach((x, i) => {
      if (x.bad && x.bad !== 'good') bad[x.bad] = (bad[x.bad] || 0) + 1;
      if (x.club === 'Pt') return;
      const d = shotDist(h, i); if (d == null || d < 5) return;
      const b = (by[x.club] = by[x.club] || { all: [], good: [], bad: 0 });
      b.all.push(d); if (x.bad && x.bad !== 'good') b.bad++; else b.good.push(d);
    });
  }
  return { by, bad };
}
function clubCard(rounds) {
  const { by, bad } = clubStats(rounds);
  const keys = CLUBS.map(c => c[0]).filter(k => by[k]);
  if (!keys.length) return '';
  const u = S.settings.unit;
  const med = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
  const badTotal = sum(Object.values(bad));
  return `<div class="card"><h2>My club distances <span class="sub">${u}</span></h2>
    <table class="tbl"><thead><tr><th>Club</th><th>Shots</th><th>Typical</th><th>Longest</th><th>Mishits</th></tr></thead><tbody>
    ${keys.map(k => { const b = by[k], typ = med(b.good.length ? b.good : b.all);
      return `<tr><td><b>${esc(CLUB_NAME[k])}</b></td><td>${b.all.length}</td><td><b>${fd(typ)}</b></td><td>${fd(Math.max(...b.all))}</td><td>${b.bad ? fmtPct(b.bad, b.all.length) : '–'}</td></tr>`; }).join('')}
    </tbody></table>
    <div class="sub" style="margin-top:6px">Typical = middle distance of your good shots, so one great or topped shot doesn't skew it.</div>
    ${badTotal ? `<h3>Mishits</h3><div class="legend" style="font-size:13px">${MISHITS.filter(m => bad[m[0]]).map(([k, l]) => `<span><b>${l}</b> ${bad[k]}</span>`).join('')}</div>` : ''}
  </div>`;
}

/* ---------- actions ---------- */
Object.assign(ACTIONS, {
  openMap() { S.view = 'map'; window.scrollTo(0, 0); },
  closeMap() { S.view = 'play'; },
  enterScore() { M.sheet = null; S.fromMap = true; S.view = 'play'; window.scrollTo(0, 0); },
  sheet(v) { M.sheet = v || null; },
  goHome() { S.view = 'home'; },
  pickClub(v) { M.club = v; },
  markShot() { markShot(); if (!M.sheet) toast(`Shot ${curHole().shots.length} marked · ${CLUB_NAME[curHole().shots[curHole().shots.length - 1].club]}`); },
  setScore(v) { const h = curHole(); clampHole(h); h.score = Number(v); clampHole(h); touch(h); },
  setPutts(v) { const h = curHole(); clampHole(h); h.putts = Number(v); clampHole(h); touch(h); },
  finishHoleMap() {
    M.who = null; ROT.follow = true; M.aim = null; M.aimClub = null;
    const r = activeRound(), h = curHole(); clampHole(h); touch(h); learnHoleGeo(h); M.sheet = null; M.target = null;
    if (S.hole >= r.holes.length - 1) { if (confirm('Finish the round?')) ACTIONS.finishRound(); return; }
    S.hole++; M.club = 'Dr'; setTimeout(fitHole, 0);
  },
  shotLie(v) { const s = curHole().shots; if (s && s.length) { const x = s[s.length - 1]; x.lie = x.lie === v ? null : v; } },
  shotPen(v) { const h = curHole(), s = h.shots; if (s && s.length) { const x = s[s.length - 1]; x.pen = x.pen === v ? null : v; syncPens(h, true); } },
  badShot(v) { const s = curHole().shots; if (s && s.length) { const x = s[s.length - 1]; x.bad = x.bad === v ? null : v; } },
  delShot(v) { if (confirm('Delete this shot?')) { curHole().shots.splice(Number(v), 1); syncPens(curHole()); } },
  toggleFlag() { M.setFlag = !M.setFlag; M.target = null; M.sheet = null; },
  clearTarget() { M.target = null; },
  recenter() { ROT.follow = true; fitHole(); },
  mapPrev() { ROT.follow = true; S.hole = Math.max(0, S.hole - 1); M.target = null; M.aim = null; M.aimClub = null; M.setPin = M.setTee = false; M.club = 'Dr'; setTimeout(fitHole, 0); },
  mapNext() { ROT.follow = true; const h = curHole(); if (!h.done && h.score != null) h.done = true; learnHoleGeo(h); S.hole = Math.min(activeRound().holes.length - 1, S.hole + 1); M.target = null; M.aim = null; M.aimClub = null; M.setPin = M.setTee = false; M.club = 'Dr'; setTimeout(fitHole, 0); },
  findGreens() { M.sheet = null; autoFind(true); },
  clearGreen() { delete courseGeo().holes[curHole().n]; saveGeo(); },
});
