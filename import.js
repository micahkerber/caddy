/* Course import: OpenStreetMap for hole shapes (free), OpenGolfAPI for par, handicap and tee ratings (free, best effort). */
UI.impMode = 'name';
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const TEE_COLORS = { red: '#e8566a', white: '#ffffff', blue: '#4a4cf5', black: '#111111', gold: '#d4a72c', green: '#2f7a3a', yellow: '#f6c744', silver: '#aab0b6', orange: '#f08a24' };

function importCard(c) {
  return `<div class="card"><div class="label">Import hole data</div>
    <p class="muted small">Fills in tee, green, bunkers and water from OpenStreetMap, plus par and handicap from OpenGolfAPI when it has them. Holes you've already mapped are kept. Needs a data connection, and works best if you check each hole on the map afterwards.</p>
    <div class="seg inl sp"><button class="${UI.impMode === 'name' ? 'on' : ''}" data-act="impMode" data-k="name">Find by course name</button><button class="${UI.impMode === 'gps' ? 'on' : ''}" data-act="impMode" data-k="gps">Use my location</button></div>
    <label class="chk"><input type="checkbox" id="impOver"> Replace holes I've already mapped</label>
    <button class="btn primary wide sp" data-act="importCourse">Import from OpenStreetMap</button><p id="impMsg" class="muted small"></p></div>`;
}
A.impMode = el => { UI.impMode = el.dataset.k; rerender(); };

async function overpass(q) {
  // ask every server at once and take the first good answer
  const ctrls = [], errs = [];
  const tries = OVERPASS.map(url => new Promise((res, rej) => {
    const ctrl = new AbortController(); ctrls.push(ctrl);
    const t = setTimeout(() => ctrl.abort(), 35000);
    fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: ctrl.signal })
      .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(j => { clearTimeout(t); res(j); })
      .catch(e => { clearTimeout(t); errs.push(url.split('/')[2] + ': ' + (e && e.name === 'AbortError' ? 'timed out' : (e && e.message) || e)); rej(e); });
  }));
  try { const j = await Promise.any(tries); ctrls.forEach(c => c.abort()); return j; }
  catch (e) { throw new Error(errs.join(' | ')); }
}
/* Find the course's spot on the map first: a cheap lookup that makes the big query much lighter. */
async function geocode(name) {
  try {
    const r = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=5&q=' + encodeURIComponent(name));
    if (!r.ok) return null;
    const list = await r.json();
    const hit = list.find(x => /golf/i.test((x.type || '') + (x.class || '') + (x.display_name || ''))) || null;
    return hit ? { lat: +hit.lat, lng: +hit.lon } : null;
  } catch (e) { return null; }
}
const getPos = () => new Promise((res, rej) => {
  if (!navigator.geolocation) return rej(new Error('no gps'));
  navigator.geolocation.getCurrentPosition(p => res({ lat: p.coords.latitude, lng: p.coords.longitude }), rej, { enableHighAccuracy: true, timeout: 15000 });
});

function autoFB(h) {
  const m = 8 / GC.YD;
  h.front = GC.offsetPoint(h.center, GC.bearing(h.center, h.tee), m);
  h.back = GC.offsetPoint(h.center, GC.bearing(h.tee, h.center), m);
}

async function fetchOGA(c, parsed) {
  try {
    const q = OSM.coreName(c.name);
    const ref = (parsed.holes[0] && parsed.holes[0].tee) || (c.holes.find(h => h.tee) || {}).tee || null;
    const r = await fetch('https://api.opengolfapi.org/api/v1/courses/search?q=' + encodeURIComponent(q) + '&limit=10');
    if (!r.ok) return null;
    const list = ((await r.json()).courses || []).filter(x => x.course_name && x.course_name.toLowerCase().includes(q.toLowerCase()) && x.latitude != null);
    if (!list.length) return null;
    if (ref) list.sort((a, b) => GC.distM(ref, { lat: a.latitude, lng: a.longitude }) - GC.distM(ref, { lat: b.latitude, lng: b.longitude }));
    else if (list.length > 1) return null; // can't tell which one is yours without a location
    const pick = list[0];
    if (ref && GC.distM(ref, { lat: pick.latitude, lng: pick.longitude }) > 8000) return null;
    const d = await (await fetch('https://api.opengolfapi.org/api/v1/courses/' + encodeURIComponent(pick.id))).json();
    return { name: pick.course_name, data: OSM.parseOGA(d) };
  } catch (e) { return null; }
}

function mergeImport(c, parsed, oga, over) {
  const s = { placed: 0, greens: 0, haz: 0, par: 0, hcp: 0, tees: 0, kept: 0 };
  parsed.holes.forEach(p => {
    const h = c.holes[p.n - 1]; if (!h) return;
    if (!(h.tee && h.center) || over) {
      h.tee = p.tee; h.center = p.center;
      if (p.hasGreen) { h.front = p.front; h.back = p.back; s.greens++; } else autoFB(h);
      if (!h.hazards.length || over) { h.hazards = p.hazards; s.haz += p.hazards.length; }
      s.placed++;
    } else s.kept++;
    if (p.par && (!h.parSet || over)) { h.par = p.par; h.parSet = true; s.par++; }
    if (p.hcp && (h.hcp == null || over)) { h.hcp = p.hcp; s.hcp++; }
  });
  if (oga) {
    Object.keys(oga.data.holes).forEach(k => {
      const h = c.holes[k - 1], v = oga.data.holes[k]; if (!h) return;
      if (v.par && !h.parSet) { h.par = v.par; h.parSet = true; s.par++; }
      if (v.hcp && h.hcp == null) { h.hcp = v.hcp; s.hcp++; }
    });
    if (c.teesDefault && oga.data.tees.length) {
      c.tees = oga.data.tees.map(t => ({ name: t.name, color: TEE_COLORS[t.name.toLowerCase().split(/[ /]/)[0]] || '#888888', slope: t.slope, rating: t.rating }));
      c.teesDefault = false; s.tees = c.tees.length;
    }
  }
  return s;
}

A.importCourse = async el => {
  const c = courseById(UI.courseId), msg = $('#impMsg'), over = $('#impOver') && $('#impOver').checked;
  el.disabled = true;
  try {
    let around = null, parsed;
    if (UI.impMode === 'gps') {
      msg.textContent = 'Getting your location…';
      try { around = await getPos(); } catch (e) { msg.textContent = 'Could not get your location. Allow Location for this site, then try again.'; return; }
    }
    if (!around) { msg.textContent = 'Locating the course…'; around = await geocode(c.name); }
    const t0 = Date.now(); const tick = setInterval(() => { msg.textContent = 'Searching OpenStreetMap… ' + Math.round((Date.now() - t0) / 1000) + 's (up to 35s)'; }, 1000); msg.textContent = 'Searching OpenStreetMap…';
    try { parsed = OSM.parse(await overpass(OSM.query(c.name, around))); } finally { clearInterval(tick); }
    if (!parsed.holes.length && !around) {
      msg.textContent = 'Not found by name. Trying near your location…';
      try { around = await getPos(); parsed = OSM.parse(await overpass(OSM.query(c.name, around))); } catch (e) { /* fall through to the not-found message */ }
    }
    msg.textContent = 'Checking OpenGolfAPI…';
    const oga = await fetchOGA(c, parsed);
    if (!parsed.holes.length && !(oga && Object.keys(oga.data.holes).length)) {
      msg.textContent = '';
      openSheet(`<h3>Nothing found</h3><p class="muted">OpenStreetMap doesn't have mapped holes for this course, or the name didn't match. Try "Use my location" while you're standing on the course, or map the holes by hand.</p><button class="btn wide sp" data-act="closeSheet">OK</button>`);
      return;
    }
    const s = mergeImport(c, parsed, oga, over);
    save(); msg.textContent = '';
    const st = parsed.stats;
    openSheet(`<h3>Import finished</h3>
      <div class="list">
        <div class="shotrow"><span>Holes placed (tee + green)</span><b>${s.placed}</b></div>
        <div class="shotrow"><span>Greens with front and back</span><b>${s.greens}</b></div>
        <div class="shotrow"><span>Bunkers and water added</span><b>${s.haz}</b></div>
        <div class="shotrow"><span>Par set</span><b>${s.par}</b></div>
        <div class="shotrow"><span>Hole handicap set</span><b>${s.hcp}</b></div>
        ${s.tees ? `<div class="shotrow"><span>Tee ratings from OpenGolfAPI</span><b>${s.tees}</b></div>` : ''}
        ${s.kept ? `<div class="shotrow"><span>Already mapped, kept</span><b>${s.kept}</b></div>` : ''}
      </div>
      ${st.missing.length && st.holes ? `<p class="muted small sp">Not found in OpenStreetMap: hole${st.missing.length === 1 ? '' : 's'} ${st.missing.join(', ')}. Map ${st.missing.length === 1 ? 'it' : 'those'} by hand.</p>` : ''}
      <p class="muted small sp">${oga ? 'OpenGolfAPI matched "' + esc(oga.name) + '".' : 'OpenGolfAPI had no match, so par and handicap may need a quick check.'} Imported data can be off by a few yards, so open a few holes on the map to check the pins.</p>
      <button class="btn primary wide sp" data-act="closeSheet">Review holes</button>`);
    rerender();
  } catch (e) {
    msg.textContent = 'Import failed (' + ((e && e.message) || e) + '). Try again in a minute, or use "Use my location" on the course.';
  } finally { el.disabled = false; }
};
