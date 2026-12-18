/* The hole screen: satellite map, live GPS yardages, plays-like, shot logging, score entry, and hole mapping. */
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const ESRI_ATTR = 'Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics';
const HS = { mode: null, courseId: null, n: 1, roundId: null, map: null, pos: null, watch: null, gpsErr: null,
  target: null, tool: 'center', hazType: 'water', wx: null, elev: null, sc: null, ref: null, off: false };

const curCourse = () => courseById(HS.courseId);
const curHole = () => curCourse().holes[HS.n - 1];
const curRound = () => HS.roundId ? roundById(HS.roundId) : null;
const roundHole = () => { const r = curRound(); return r && r.holes[HS.n - 1]; };
const pt = o => o ? { lat: o.lat, lng: o.lng } : null;
const yd = (a, b) => (a && b) ? GC.distYd(a, b) : null;
const fmtYd = v => v == null ? '--' : String(Math.round(v));

function icon(html, size, cls) { return L.divIcon({ className: cls || '', html, iconSize: [size, size], iconAnchor: [size / 2, size / 2] }); }

/* ---------- open / close ---------- */
function openHole(o) {
  if (typeof L === 'undefined') {
    toast('The map library did not load. Check your connection, then reload the app.');
    return;
  }
  Object.assign(HS, { mode: o.mode, courseId: o.courseId, n: o.n, roundId: o.roundId || null, target: null, tool: 'tee', wx: null, elev: null });
  document.body.classList.add('holeopen');
  const el = $('#hole');
  el.hidden = false;
  el.innerHTML = `<div id="map"></div><button id="xbtn" data-act="holeClose" aria-label="Close">×</button><div id="banner" hidden></div><div id="lp"></div><div id="rp"></div><div id="bb"></div><div id="ep" hidden></div>`;
  HS.map = L.map('map', { zoomControl: false, zoomSnap: 0.25, maxZoom: 21, attributionControl: true });
  HS.map.attributionControl.setPrefix(false);
  L.tileLayer(ESRI, { maxNativeZoom: 19, maxZoom: 21, crossOrigin: true, attribution: ESRI_ATTR }).addTo(HS.map);
  HS.gHole = L.layerGroup().addTo(HS.map);
  HS.gMeasure = L.layerGroup().addTo(HS.map);
  HS.gShots = L.layerGroup().addTo(HS.map);
  HS.map.on('click', onMapClick);
  HS.playerMarker = null; HS.accCircle = null; HS.refLine = null;
  startGps();
  showHole(o.n, true);
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
}

function closeHole() {
  stopGps();
  if (HS.map) { HS.map.stop(); HS.map.remove(); HS.map = null; }
  HS.mode = null;
  const el = $('#hole'); el.hidden = true; el.innerHTML = '';
  document.body.classList.remove('holeopen');
  closeSheet();
  if (UI.courseId || document.getElementById('view')) rerender();
}
A.holeClose = () => closeHole();

/* ---------- GPS ---------- */
function startGps() {
  stopGps();
  if (!navigator.geolocation) { HS.gpsErr = 'This browser has no GPS'; return; }
  HS.watch = navigator.geolocation.watchPosition(p => {
    HS.pos = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, t: Date.now() };
    HS.gpsErr = null;
    updatePlayer(); refresh(); fetchEnv();
  }, e => {
    HS.gpsErr = e.code === 1 ? 'Location is blocked. In iPhone Settings, allow Location for Safari Websites.' : 'Waiting for GPS…';
    refresh();
  }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
}
function stopGps() { if (HS.watch != null && navigator.geolocation) navigator.geolocation.clearWatch(HS.watch); HS.watch = null; HS.pos = null; HS.gpsErr = null; }

function updatePlayer() {
  if (!HS.map || !HS.pos) return;
  const ll = [HS.pos.lat, HS.pos.lng];
  if (!HS.playerMarker) {
    // first GPS fix on a hole that isn't mapped yet: jump to where you're standing
    const h = curHole();
    if (!h.tee && !h.center && !h.front && !h.back && !h.hazards.length) HS.map.setView(ll, 18, { animate: false });
    HS.playerMarker = L.marker(ll, { icon: icon('<div class="me"></div>', 22), interactive: false, zIndexOffset: 1000 }).addTo(HS.map);
    HS.accCircle = L.circle(ll, { radius: HS.pos.acc, color: '#3b82f6', weight: 1, fillOpacity: 0.08, interactive: false }).addTo(HS.map);
  } else { HS.playerMarker.setLatLng(ll); HS.accCircle.setLatLng(ll).setRadius(HS.pos.acc); }
}

/* ---------- wind + elevation (free Open-Meteo, no key) ---------- */
async function fetchEnv() {
  if (HS.mode !== 'play') return;
  const hole = curHole(), c = hole.center, ref = HS.ref;
  if (!c || !ref) return;
  const now = Date.now();
  try {
    if (!HS.wxBusy && (!HS.wx || now - HS.wx.t > 600000)) {
      HS.wxBusy = true;
      const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${c.lat.toFixed(4)}&longitude=${c.lng.toFixed(4)}&current=wind_speed_10m,wind_direction_10m,temperature_2m&wind_speed_unit=mph&temperature_unit=fahrenheit`);
      const j = await r.json();
      HS.wx = { mph: j.current.wind_speed_10m, dir: j.current.wind_direction_10m, temp: j.current.temperature_2m, t: now };
      HS.wxBusy = false; refresh();
    }
  } catch (e) { HS.wxBusy = false; if (!HS.wx) HS.wx = { t: now - 540000, fail: true }; }
  try {
    const key = [ref.lat.toFixed(4), ref.lng.toFixed(4), c.lat.toFixed(4), c.lng.toFixed(4)].join();
    const cKey = c.lat.toFixed(4) + c.lng.toFixed(4);
    const stale = HS.elev && (HS.elev.fail ? now - HS.elev.t > 30000 : (GC.distM(HS.elev.ref, ref) > 40 || HS.elev.cKey !== cKey));
    if (!HS.elevBusy && (!HS.elev || stale)) {
      HS.elevBusy = true;
      const r = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${ref.lat.toFixed(5)},${c.lat.toFixed(5)}&longitude=${ref.lng.toFixed(5)},${c.lng.toFixed(5)}`);
      const j = await r.json();
      HS.elev = { key, ref: pt(ref), cKey, diffFt: (j.elevation[1] - j.elevation[0]) * GC.FT_PER_M };
      HS.elevBusy = false; refresh();
    }
  } catch (e) { HS.elevBusy = false; HS.elev = { fail: true, t: now, ref: pt(ref), key: '' }; }
}

/* ---------- drawing a hole ---------- */
const FLAG = '<svg viewBox="0 0 24 30" width="26" height="32"><path d="M5 28V3" stroke="#111" stroke-width="2.2" fill="none"/><path d="M5 3l14 5-14 5z" fill="#f6c744" stroke="#111" stroke-width="1.2"/><circle cx="5" cy="28" r="2.6" fill="#111"/></svg>';

function showHole(n, first) {
  HS.n = n; HS.target = null; HS.elev = null;
  const r = curRound(); if (r) { r.cur = n; save(); }
  drawHole();
  fitHole();
  renderChrome();
  refresh();
  fetchEnv();
}

function drawHole() {
  const hole = curHole(), edit = HS.mode === 'edit';
  HS.gHole.clearLayers(); HS.gMeasure.clearLayers(); drawShots();
  const mk = (p, ic, key) => {
    const m = L.marker([p.lat, p.lng], { icon: ic, draggable: edit, zIndexOffset: 500, keyboard: false }).addTo(HS.gHole);
    if (edit) m.on('dragend', () => { const ll = m.getLatLng(); hole[key] = { lat: ll.lat, lng: ll.lng }; save(); renderChrome(); });
    return m;
  };
  if (hole.tee) mk(hole.tee, icon('<div class="mk tee"></div>', 18), 'tee');
  if (hole.center) mk(hole.center, L.divIcon({ className: '', html: FLAG, iconSize: [26, 32], iconAnchor: [5, 30] }), 'center');
  if (hole.front) mk(hole.front, icon('<div class="mk fb">F</div>', 16), 'front');
  if (hole.back) mk(hole.back, icon('<div class="mk fb">B</div>', 16), 'back');
  hole.hazards.forEach(hz => {
    const letter = { water: 'W', bunker: 'B', trees: 'T', other: '!' }[hz.type] || '!';
    const m = L.marker([hz.lat, hz.lng], { icon: L.divIcon({ className: '', html: `<div class="hz ${hz.type}"><b>${letter}</b>${edit ? '' : `<span class="hzd" data-id="${hz.id}"></span>`}</div>`, iconSize: [56, 22], iconAnchor: [11, 11] }), draggable: edit, zIndexOffset: 400, keyboard: false }).addTo(HS.gHole);
    if (edit) m.on('dragend', () => { const ll = m.getLatLng(); hz.lat = ll.lat; hz.lng = ll.lng; save(); });
  });
}

function drawShots() {
  const r = curRound(); HS.gShots.clearLayers();
  if (!r || HS.mode !== 'play') return;
  const s = r.shots.filter(x => x.hole === HS.n && x.lat != null).sort((a, b) => a.t - b.t);
  s.forEach((x, i) => {
    L.marker([x.lat, x.lng], { icon: icon(`<div class="shotdot">${i + 1}</div>`, 20), interactive: false }).addTo(HS.gShots);
    if (i > 0) L.polyline([[s[i - 1].lat, s[i - 1].lng], [x.lat, x.lng]], { color: '#f6c744', weight: 2, dashArray: '4 5', interactive: false }).addTo(HS.gShots);
  });
}

function fitHole() {
  const hole = curHole(), m = HS.map;
  const pts = [hole.tee, hole.front, hole.center, hole.back, ...hole.hazards].filter(Boolean).map(p => [p.lat, p.lng]);
  const opts = { paddingTopLeft: [70, 70], paddingBottomRight: [HS.mode === 'edit' ? 20 : 110, HS.mode === 'edit' ? 250 : 120], maxZoom: 19.5, animate: false };
  if (pts.length >= 2) { m.fitBounds(L.latLngBounds(pts), opts); return; }
  if (pts.length === 1) { m.setView(pts[0], 18.5, { animate: false }); return; }
  // unmapped hole: start near the previous green (the next tee is usually close), else near you
  const prev = HS.n > 1 ? curCourse().holes[HS.n - 2].center : null;
  const next = HS.n < 18 ? curCourse().holes[HS.n].tee : null;
  const anyMapped = curCourse().holes.map(h => h.center || h.tee).find(Boolean);
  const start = prev || next || (HS.pos && pt(HS.pos)) || anyMapped;
  if (start) m.setView([start.lat, start.lng], 17.5, { animate: false });
  else if (HS.pos) m.setView([HS.pos.lat, HS.pos.lng], 17.5, { animate: false });
  else m.setView([29.7, -95.7], 11, { animate: false });
}

/* ---------- chrome: panels, bar, edit panel ---------- */
function renderChrome() {
  const hole = curHole(), edit = HS.mode === 'edit';
  $('#lp').hidden = $('#rp').hidden = $('#bb').hidden = edit;
  $('#ep').hidden = !edit;
  $('#xbtn').hidden = edit;
  if (edit) { renderEdit(); return; }
  $('#lp').innerHTML = `<div class="lp-i"><small>Hole</small><b>${hole.n}</b><small>Par</small><b>${hole.par}</b><small>HCP</small><b>${hole.hcp ?? '–'}</b></div>
    <button data-act="shotSheet"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>Shot${shotCountHole() ? ' (' + shotCountHole() + ')' : ''}</button>
    <button data-act="hazSheet"><svg viewBox="0 0 24 24"><path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/></svg>Hazards</button>`;
  const r = curRound(), t = r ? GC.roundTotals(r) : null, rh = roundHole();
  $('#bb').innerHTML = `<button class="side" data-act="scorecard"><svg viewBox="0 0 24 24"><path d="M5 3h14v18H5zM9 8h6M9 12h6M9 16h4"/></svg>Card</button>
    <button class="arr" data-act="holeNav" data-d="-1" aria-label="Previous hole">‹</button>
    <button class="enter" data-act="enterScore"><span class="badge">${t && t.holes ? toParStr(t.toPar) : 'E'}</span>${rh && rh.score != null ? 'Hole ' + rh.score + ' · edit' : 'Enter Score'}</button>
    <button class="arr" data-act="holeNav" data-d="1" aria-label="Next hole">›</button>
    <button class="side" data-act="holeMore"><svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></svg>More</button>`;
}
const shotCountHole = () => { const r = curRound(); return r ? r.shots.filter(s => s.hole === HS.n).length : 0; };

A.holeNav = el => {
  const n = HS.n + (+el.dataset.d);
  if (n < 1 || n > 18) return;
  showHole(n);
};

/* ---------- live numbers ---------- */
function computeD() {
  const hole = curHole(), c = hole.center;
  HS.ref = null; HS.off = false;
  if (!c) return null;
  if (HS.pos) {
    const near = GC.distYd(HS.pos, c) < 1000 || (hole.tee && GC.distYd(HS.pos, hole.tee) < 300);
    if (near) HS.ref = HS.pos; else HS.off = true;
  }
  if (!HS.ref && hole.tee) HS.ref = hole.tee;
  if (!HS.ref) return { center: null };
  const d = { front: yd(HS.ref, hole.front), center: yd(HS.ref, c), back: yd(HS.ref, hole.back) };
  d.bearing = GC.bearing(HS.ref, c);
  return d;
}

function refresh() {
  if (!HS.map || HS.mode !== 'play') { if (HS.mode === 'edit') refreshEditInfo(); return; }
  const hole = curHole(), d = computeD();
  // banner
  const b = $('#banner');
  let msg = '';
  if (!hole.center) msg = '';
  else if (HS.gpsErr && !HS.pos) msg = HS.gpsErr + ' Showing distance from the tee.';
  else if (!HS.pos) msg = 'Waiting for GPS… showing distance from the tee.';
  else if (HS.off) msg = 'Looks like you are not on or near this hole';
  else if (HS.pos.acc > 40) msg = 'GPS is weak (±' + Math.round(HS.pos.acc * GC.YD) + ' yds). Distances may be off.';
  b.hidden = !msg; b.textContent = msg;

  // line from you to the green
  if (HS.refLine) { HS.map.removeLayer(HS.refLine); HS.refLine = null; }
  if (d && HS.ref && hole.center && HS.ref === HS.pos) HS.refLine = L.polyline([[HS.pos.lat, HS.pos.lng], [hole.center.lat, hole.center.lng]], { color: '#fff', weight: 2, opacity: 0.85, dashArray: '2 6', interactive: false }).addTo(HS.map);

  // right panel
  if (!hole.center) {
    $('#rp').innerHTML = `<div class="unmapped"><b>Not mapped</b><small>Tee and green are needed for yardages.</small><button class="btn small primary" data-act="mapThis">Map this hole</button></div>`;
  } else if (d) {
    const headMph = HS.wx && !HS.wx.fail ? GC.headwind(HS.wx.dir, HS.wx.mph, d.bearing) : null;
    const eFt = HS.elev && !HS.elev.fail ? HS.elev.diffFt : null;
    const pl = d.center != null ? GC.playsLike(d.center, eFt || 0, headMph || 0) : null;
    const tbl = clubTbl();
    const sug = pl ? GC.suggestClub(tbl, pl.total) : null;
    const rel = headMph == null ? '' : Math.abs(headMph) < 1 ? 'calm' : headMph > 0 ? 'head' : 'tail';
    const angle = HS.wx && !HS.wx.fail ? (HS.wx.dir + 180 - d.bearing) : 0;
    $('#rp').innerHTML = `<div class="rp-d"><small>${fmtYd(d.front)}</small><b>${fmtYd(d.center)}</b><small>${fmtYd(d.back)}</small></div>
      <div class="rp-e"><label>Plays Like</label><strong>${pl ? Math.round(pl.total) : '--'}</strong>${pl && (eFt != null || headMph != null) ? `<small>${pl.elev ? (pl.elev > 0 ? '+' : '') + Math.round(pl.elev) + ' elev ' : ''}${pl.wind ? (pl.wind > 0 ? '+' : '') + Math.round(pl.wind) + ' wind' : ''}</small>` : ''}
      <label>Wind</label><strong>${HS.wx && !HS.wx.fail ? `<span class="arrow" style="transform:rotate(${angle}deg)">↑</span>${Math.round(HS.wx.mph)}<em> mph</em>` : '--'}</strong>${rel ? `<small>${rel === 'calm' ? 'calm' : rel === 'head' ? 'into you' : 'helping'}</small>` : ''}
      <label>Elevation</label><strong>${eFt != null ? (eFt > 0 ? '+' : '') + Math.round(eFt) + '<em> ft</em>' : '--'}</strong>
      <label>Club</label><strong class="sug">${sug ? esc(sug.name) : '--'}</strong></div>`;
  }
  // hazard labels
  document.querySelectorAll('.hzd').forEach(el => {
    const hz = hole.hazards.find(h => h.id === el.dataset.id);
    el.textContent = hz && HS.ref ? Math.round(GC.distYd(HS.ref, hz)) : '';
  });
  drawMeasure();
}
A.mapThis = () => { HS.mode = 'edit'; HS.tool = 'tee'; closeSheet(); drawHole(); fitHole(); renderChrome(); };

/* ---------- tap to measure ---------- */
function onMapClick(e) {
  if (HS.mode === 'edit') { placePoint(e.latlng); return; }
  if (HS.mode !== 'play') return;
  HS.target = { lat: e.latlng.lat, lng: e.latlng.lng };
  drawMeasure();
}
function drawMeasure() {
  HS.gMeasure.clearLayers();
  const hole = curHole(), t = HS.target, ref = HS.ref || (HS.pos && pt(HS.pos));
  if (!t || !ref) return;
  const lab = (a, b, txt) => L.marker([(a.lat + b.lat) / 2, (a.lng + b.lng) / 2], { icon: L.divIcon({ className: '', html: `<div class="ml">${txt}</div>`, iconSize: [46, 20], iconAnchor: [23, 10] }), interactive: false }).addTo(HS.gMeasure);
  L.polyline([[ref.lat, ref.lng], [t.lat, t.lng]], { color: '#fff', weight: 2.5, interactive: false }).addTo(HS.gMeasure);
  lab(ref, t, Math.round(GC.distYd(ref, t)));
  if (hole.center) { L.polyline([[t.lat, t.lng], [hole.center.lat, hole.center.lng]], { color: '#f6c744', weight: 2.5, interactive: false }).addTo(HS.gMeasure); lab(t, hole.center, Math.round(GC.distYd(t, hole.center))); }
  const m = L.marker([t.lat, t.lng], { icon: icon('<div class="tgt"></div>', 24), zIndexOffset: 900 }).addTo(HS.gMeasure);
  m.on('click', ev => { L.DomEvent.stopPropagation(ev); HS.target = null; drawMeasure(); });
}

/* ---------- shots ---------- */
function holeShots() { const r = curRound(); return r ? r.shots.filter(s => s.hole === HS.n).sort((a, b) => a.t - b.t) : []; }

A.shotSheet = () => {
  const r = curRound(); if (!r) return;
  const tbl = clubTbl(), d = computeD();
  const pl = d && d.center != null ? GC.playsLike(d.center, HS.elev && !HS.elev.fail ? HS.elev.diffFt : 0, HS.wx && !HS.wx.fail ? GC.headwind(HS.wx.dir, HS.wx.mph, d.bearing) : 0) : null;
  const sug = pl ? GC.suggestClub(tbl, pl.total) : null;
  const shots = holeShots();
  const dists = {}; GC.shotDistances(shots).forEach(x => { dists[x.id] = x.yds; });
  openSheet(`<h3>Log shot · hole ${HS.n}</h3><p class="muted small">Tap the club <b>right before you hit</b>, standing at your ball. The distance is measured to where you hit your next shot.${HS.pos ? '' : ' <b>Waiting for GPS.</b>'}</p>
    <div class="chips">${S.bag.map((c, i) => `<button class="chip ${sug && sug.name === c.name ? 'sug' : ''}" data-act="logShot" data-club="${esc(c.name)}">${esc(c.name)}${tbl[i].value && c.name !== 'Putter' ? `<small>${Math.round(tbl[i].value)}</small>` : ''}</button>`).join('')}</div>
    ${shots.length ? `<div class="label sp">This hole</div><div class="list">${shots.map((s, i) => `<div class="shotrow"><span>${i + 1}. <b>${esc(s.club)}</b></span><small>${dists[s.id] ? Math.round(dists[s.id]) + ' yds' : s.lat == null ? 'no GPS' : ''}</small><button class="x" data-act="delShot" data-id="${s.id}" aria-label="Delete shot">×</button></div>`).join('')}</div>` : ''}
    <button class="btn wide sp" data-act="closeSheet">Close</button>`);
};
A.logShot = el => {
  const r = curRound(); if (!r) return;
  const prev = holeShots().filter(s => s.club !== 'Putter').slice(-1)[0];
  const s = { id: uid(), hole: HS.n, club: el.dataset.club, t: Date.now() };
  if (HS.pos) { s.lat = HS.pos.lat; s.lng = HS.pos.lng; s.acc = Math.round(HS.pos.acc); }
  r.shots.push(s); save();
  let msg = s.club + ' logged';
  if (!HS.pos) msg += ' (no GPS fix, distance not measured)';
  else if (prev && prev.lat != null) { const dd = GC.distYd(prev, s); if (dd >= 8 && dd <= 400) msg = `${prev.club}: ${Math.round(dd)} yds · ` + msg; }
  closeSheet(); toast(msg); drawShots(); renderChrome();
};
A.delShot = el => { const r = curRound(); r.shots = r.shots.filter(s => s.id !== el.dataset.id); save(); drawShots(); renderChrome(); A.shotSheet(); };

A.hazSheet = () => {
  const hole = curHole(), ref = HS.ref;
  const names = { water: 'Water', bunker: 'Bunker', trees: 'Trees / OB', other: 'Hazard' };
  const list = hole.hazards.map(h => ({ h, d: ref ? GC.distYd(ref, h) : null })).sort((a, b) => (a.d || 0) - (b.d || 0));
  openSheet(`<h3>Hazards · hole ${HS.n}</h3>${list.length ? `<div class="list">${list.map(x => `<div class="shotrow"><span class="hzchip ${x.h.type}">${names[x.h.type]}</span><small></small><b>${x.d != null ? Math.round(x.d) + ' yds' : '--'}</b></div>`).join('')}</div>` : '<p class="muted">No hazards mapped on this hole. Add them in map mode.</p>'}
    <div class="row sp"><button class="btn" data-act="mapThis">Edit hole map</button><button class="btn primary" data-act="closeSheet">Close</button></div>`);
};

/* ---------- score entry ---------- */
A.enterScore = () => {
  const h = roundHole(), hole = curHole(); if (!h) return;
  const putts = holeShots().filter(s => s.club === 'Putter').length;
  HS.sc = { score: h.score ?? hole.par, putts: h.putts ?? (putts || 2), fw: h.fw || null, pen: h.pen || 0, gir: h.gir ?? null };
  scoreSheet();
};
function scoreSheet() {
  const hole = curHole(), s = HS.sc;
  const autoGir = (s.score - s.putts) <= hole.par - 2;
  const stepper = (f, label) => `<div class="step"><span>${label}</span><button data-act="step" data-f="${f}" data-d="-1">−</button><b>${s[f]}</b><button data-act="step" data-f="${f}" data-d="1">+</button></div>`;
  const seg = (items, cur, act) => `<div class="seg inl">${items.map(([v, l]) => `<button class="${cur === v ? 'on' : ''}" data-act="${act}" data-v="${v}">${l}</button>`).join('')}</div>`;
  openSheet(`<h3>Hole ${HS.n} · Par ${hole.par}</h3><div class="resname">${GC.resultName(s.score, hole.par)}</div>
    ${stepper('score', 'Score')}${stepper('putts', 'Putts')}${stepper('pen', 'Penalties')}
    ${hole.par > 3 ? `<div class="step"><span>Fairway</span>${seg([['hit', 'Hit'], ['left', 'Left'], ['right', 'Right']], s.fw, 'setFw')}</div>` : ''}
    <div class="step"><span>Green in reg.</span>${seg([['auto', 'Auto ' + (autoGir ? '✓' : '·')], ['yes', 'Yes'], ['no', 'No']], s.gir == null ? 'auto' : s.gir ? 'yes' : 'no', 'setGir')}</div>
    <div class="row sp"><button class="btn" data-act="closeSheet">Cancel</button><button class="btn primary" data-act="saveScore">Save${HS.n < 18 ? ' & next hole' : ''}</button></div>`);
}
A.step = el => { const f = el.dataset.f; HS.sc[f] = Math.max(f === 'score' ? 1 : 0, HS.sc[f] + (+el.dataset.d)); scoreSheet(); };
A.setFw = el => { HS.sc.fw = HS.sc.fw === el.dataset.v ? null : el.dataset.v; scoreSheet(); };
A.setGir = el => { HS.sc.gir = { auto: null, yes: true, no: false }[el.dataset.v]; scoreSheet(); };
A.saveScore = () => {
  const h = roundHole(), s = HS.sc;
  Object.assign(h, { score: s.score, putts: Math.min(s.putts, s.score), fw: curHole().par > 3 ? s.fw : null, pen: s.pen, gir: s.gir });
  save(); closeSheet();
  if (HS.n < 18) showHole(HS.n + 1); else { renderChrome(); A.scorecard(); }
};

A.scorecard = () => {
  const r = curRound(); if (!r) return;
  openSheet(`<h3>Scorecard</h3><p class="muted">${esc(r.courseName)} · ${esc(r.teeName)}</p><div class="scroll-x">${scorecardTable(r)}</div>
    <div class="row sp"><button class="btn" data-act="closeSheet">Close</button><button class="btn primary" data-act="finishRound">Finish round</button></div>`);
};

A.holeMore = () => openSheet(`<h3>More</h3><div class="menu">
  <button data-act="recenter">Center map on hole</button>
  <button data-act="meOnMap">Center map on me</button>
  <button data-act="mapThis">Edit this hole's map</button>
  <button data-act="scorecard">Scorecard</button>
  <button data-act="finishRound">Finish round</button>
  <button data-act="holeClose">Leave hole screen (round stays open)</button></div>
  <button class="btn wide sp" data-act="closeSheet">Close</button>`);
A.recenter = () => { closeSheet(); fitHole(); };
A.meOnMap = () => { closeSheet(); if (HS.pos) HS.map.setView([HS.pos.lat, HS.pos.lng], 19, { animate: false }); else toast('No GPS fix yet'); };

/* ---------- map editing ---------- */
const TOOLS = [['tee', 'Tee'], ['center', 'Green'], ['front', 'Front'], ['back', 'Back'], ['hazard', 'Hazard']];
const NEXT_TOOL = { tee: 'center', center: 'front', front: 'back' };
const HINT = { tee: 'Tap where you tee off', center: 'Tap the middle of the green', front: 'Tap the front edge of the green', back: 'Tap the back edge of the green', hazard: 'Tap a hazard to add it' };

function renderEdit() {
  const hole = curHole();
  const len = yd(hole.tee, hole.center);
  $('#ep').innerHTML = `<div class="ep-top"><b>${esc(curCourse().name)}</b><button class="btn small primary" data-act="editDone">Done</button></div>
    <div class="chips tight">${TOOLS.map(([k, l]) => `<button class="chip ${HS.tool === k ? 'on' : ''} ${k !== 'hazard' && hole[k] ? 'set' : ''}" data-act="tool" data-k="${k}">${l}${k !== 'hazard' && hole[k] ? ' ✓' : ''}${k === 'hazard' ? ' (' + hole.hazards.length + ')' : ''}</button>`).join('')}</div>
    <div class="ep-row"><span class="hint">${HINT[HS.tool]}</span><button class="btn small" data-act="placeMe">Use my location</button></div>
    ${HS.tool === 'hazard' ? `<div class="chips tight">${[['water', 'Water'], ['bunker', 'Bunker'], ['trees', 'Trees/OB'], ['other', 'Other']].map(([k, l]) => `<button class="chip ${HS.hazType === k ? 'on' : ''}" data-act="hazType" data-k="${k}">${l}</button>`).join('')}<button class="chip" data-act="clearHaz">Remove all</button></div>` : ''}
    <div class="ep-row"><div class="step inl"><span>Par</span><button data-act="parStep" data-d="-1">−</button><b>${hole.par}</b><button data-act="parStep" data-d="1">+</button></div>
      <label class="hcp">HCP <input type="number" inputmode="numeric" min="1" max="18" value="${hole.hcp ?? ''}" data-chg="holeHcp"></label>
      <button class="btn small" data-act="autoFB" ${hole.tee && hole.center ? '' : 'disabled'}>Auto F/B</button></div>
    <div class="ep-row nav"><button class="arr" data-act="holeNav" data-d="-1">‹</button><b>Hole ${HS.n}${len ? ' · ' + Math.round(len) + ' yds' : ''}</b><button class="arr" data-act="holeNav" data-d="1">›</button></div>`;
}
function refreshEditInfo() { /* player dot is drawn by updatePlayer */ }

A.tool = el => { HS.tool = el.dataset.k; renderEdit(); };
A.hazType = el => { HS.hazType = el.dataset.k; renderEdit(); };
A.clearHaz = () => { curHole().hazards = []; save(); drawHole(); renderEdit(); };
A.editDone = () => {
  if (curRound()) { HS.mode = 'play'; drawHole(); renderChrome(); refresh(); fetchEnv(); }
  else closeHole();
};
A.parStep = el => { const h = curHole(); h.par = Math.min(6, Math.max(3, h.par + (+el.dataset.d))); h.parSet = true; save(); renderEdit(); };
CHG.holeHcp = el => { const v = num(el.value); curHole().hcp = v && v >= 1 && v <= 18 ? Math.round(v) : null; save(); };
A.autoFB = () => {
  const h = curHole(); if (!h.tee || !h.center) return;
  const m = 8 / GC.YD;
  h.front = GC.offsetPoint(h.center, GC.bearing(h.center, h.tee), m);
  h.back = GC.offsetPoint(h.center, GC.bearing(h.tee, h.center), m);
  save(); drawHole(); renderEdit(); toast('Front and back set 8 yds from center');
};
A.placeMe = () => { if (!HS.pos) return toast('No GPS fix yet'); placePoint({ lat: HS.pos.lat, lng: HS.pos.lng }); };

function placePoint(ll) {
  const hole = curHole(), p = { lat: ll.lat, lng: ll.lng };
  if (HS.tool === 'hazard') hole.hazards.push({ id: uid(), type: HS.hazType, lat: p.lat, lng: p.lng });
  else { hole[HS.tool] = p; if (NEXT_TOOL[HS.tool]) HS.tool = NEXT_TOOL[HS.tool]; }
  save(); drawHole(); renderEdit();
}

/* ---------- save maps for offline use ---------- */
function tileXY(lat, lng, z) {
  const n = 2 ** z, r = lat * Math.PI / 180;
  return { x: Math.floor((lng + 180) / 360 * n), y: Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n) };
}
A.preloadMaps = async el => {
  const c = courseById(el.dataset.id), msg = $('#preMsg');
  const urls = new Set();
  c.holes.forEach(h => {
    const pts = [h.tee, h.front, h.center, h.back, ...h.hazards].filter(Boolean);
    if (pts.length < 2) return;
    const padM = 60, dLat = padM / 111320, dLng = padM / (111320 * Math.cos(pts[0].lat * Math.PI / 180));
    const lat0 = Math.min(...pts.map(p => p.lat)) - dLat, lat1 = Math.max(...pts.map(p => p.lat)) + dLat;
    const lng0 = Math.min(...pts.map(p => p.lng)) - dLng, lng1 = Math.max(...pts.map(p => p.lng)) + dLng;
    for (let z = 16; z <= 19; z++) {
      const a = tileXY(lat1, lng0, z), b = tileXY(lat0, lng1, z);
      for (let x = a.x; x <= b.x; x++) for (let y = a.y; y <= b.y; y++) urls.add(ESRI.replace('{z}', z).replace('{y}', y).replace('{x}', x));
    }
  });
  const list = [...urls];
  if (!list.length) { msg.textContent = 'Map at least one hole (tee and green) first.'; return; }
  if (list.length > 3000) { msg.textContent = 'Too many tiles (' + list.length + '). Map fewer holes.'; return; }
  let done = 0, fail = 0;
  const worker = async () => {
    while (list.length) {
      const u = list.pop();
      try { const r = await fetch(u, { mode: 'cors' }); if (!r.ok) fail++; } catch (e) { fail++; }
      done++;
      if (done % 10 === 0) msg.textContent = `Saving maps… ${done} of ${urls.size}`;
    }
  };
  msg.textContent = `Saving ${urls.size} map pieces…`;
  await Promise.all([worker(), worker(), worker(), worker()]);
  msg.textContent = fail ? `Done. ${fail} pieces failed. Try again on a better connection.` : `Saved ${urls.size} map pieces for offline use.`;
};
