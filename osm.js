/* Turns an OpenStreetMap (Overpass) result into hole data for the caddy.
   OSM golf mapping: a way tagged golf=hole runs from the tee to the green and carries
   ref (hole number), par and handicap. Greens, bunkers and water are separate shapes. */
(function (root) {
  const G = (typeof module !== 'undefined' && module.exports && typeof require === 'function') ? require('./lib.js') : root.GC;
  const newId = () => Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);

  function proj(origin) {
    const k = Math.cos(origin.lat * Math.PI / 180);
    return {
      xy: p => ({ x: (p.lng - origin.lng) * 111320 * k, y: (p.lat - origin.lat) * 110540 }),
      ll: q => ({ lat: origin.lat + q.y / 110540, lng: origin.lng + q.x / (111320 * k) })
    };
  }

  /* Points of a way, or the biggest outer ring of a relation. */
  function polyOf(el) {
    const toPts = g => g.map(n => ({ lat: n.lat, lng: n.lon }));
    if (el.geometry && el.geometry.length) return toPts(el.geometry);
    if (el.members) {
      const rings = el.members.filter(m => m.geometry && m.geometry.length > 2 && (m.role === 'outer' || !m.role));
      rings.sort((a, b) => b.geometry.length - a.geometry.length);
      if (rings.length) return toPts(rings[0].geometry);
    }
    return null;
  }

  function centroid(pts) {
    const u = pts.length > 1 && pts[0].lat === pts[pts.length - 1].lat && pts[0].lng === pts[pts.length - 1].lng ? pts.slice(0, -1) : pts;
    return { lat: u.reduce((a, p) => a + p.lat, 0) / u.length, lng: u.reduce((a, p) => a + p.lng, 0) / u.length };
  }

  function distToSeg(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    let t = l2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }
  function distToLine(p, line) {
    let best = Infinity;
    for (let i = 0; i < line.length - 1; i++) best = Math.min(best, distToSeg(p, line[i], line[i + 1]));
    return best;
  }

  /* Front and back of a green: how far the shape reaches toward and away from the tee,
     measured along the tee-to-green line through the green's middle. */
  function greenShape(tee, ring) {
    const c = centroid(ring), pr = proj(c), t = pr.xy(tee), len = Math.hypot(t.x, t.y);
    if (!len) return null;
    const u = { x: -t.x / len, y: -t.y / len };
    let mn = 0, mx = 0;
    ring.forEach(p => { const v = pr.xy(p), d = v.x * u.x + v.y * u.y; mn = Math.min(mn, d); mx = Math.max(mx, d); });
    const depth = mx - mn;
    return { center: c, front: pr.ll({ x: u.x * mn, y: u.y * mn }), back: pr.ll({ x: u.x * mx, y: u.y * mx }), depth };
  }

  function parse(json) {
    const els = (json && json.elements) || [];
    const tag = el => el.tags || {};
    const holeWays = [], greens = [], bunkers = [], waters = [];
    els.forEach(el => {
      const t = tag(el), g = t.golf;
      if (g === 'hole' && el.geometry && el.geometry.length >= 2) holeWays.push(el);
      else if (g === 'green') { const p = polyOf(el); if (p && p.length > 2) greens.push(p); }
      else if (g === 'bunker' || t.natural === 'bunker') { const p = polyOf(el); if (p && p.length > 2) bunkers.push(p); }
      else if (g === 'water_hazard' || g === 'lateral_water_hazard' || t.natural === 'water') { const p = polyOf(el); if (p && p.length > 2) waters.push(p); }
    });

    const byN = {};
    holeWays.forEach(el => {
      const t = tag(el), n = parseInt(String(t.ref || '').split(/[;,]/)[0], 10);
      if (!(n >= 1 && n <= 18)) return;
      const line = polyOf(el);
      const tee = line[0], end = line[line.length - 1];
      const yds = G.distYd(tee, end);
      if (yds < 50 || yds > 800) return;
      const par = parseInt(t.par, 10), hcp = parseInt(t.handicap, 10);
      const h = { n, par: par >= 3 && par <= 6 ? par : null, hcp: hcp >= 1 && hcp <= 18 ? hcp : null, line, tee, end, tags: Object.keys(t).length };
      if (!byN[n] || h.tags > byN[n].tags) byN[n] = h;
    });
    const list = Object.values(byN).sort((a, b) => a.n - b.n);

    const stats = { holes: list.length, greens: 0, bunkers: 0, water: 0, missing: [] };
    list.forEach(h => {
      const pr = proj(h.tee);
      h.xyLine = h.line.map(pr.xy);
      h.out = { n: h.n, par: h.par, hcp: h.hcp, tee: { lat: h.tee.lat, lng: h.tee.lng }, center: { lat: h.end.lat, lng: h.end.lng }, front: null, back: null, hazards: [], hasGreen: false };
    });

    // greens: the shape closest to where the hole line ends
    list.forEach(h => {
      let best = null, bd = 50;
      greens.forEach(ring => { const c = centroid(ring), d = G.distM(c, h.end); if (d < bd) { bd = d; best = ring; } });
      if (!best) return;
      const s = greenShape(h.tee, best);
      if (!s || s.depth < 6 || s.depth > 70) return;
      h.out.center = s.center; h.out.front = s.front; h.out.back = s.back; h.out.hasGreen = true;
      stats.greens++;
    });

    // hazards: each goes to the nearest hole within 60 m of its edge
    const assign = (rings, type) => rings.forEach(ring => {
      let best = null;
      list.forEach(h => {
        const pr = proj(h.tee);
        ring.forEach(p => {
          const d = distToLine(pr.xy(p), h.xyLine);
          if (!best || d < best.d) best = { d, h, p };
        });
      });
      if (best && best.d <= 60) best.h.out.hazards.push({ id: newId(), type, lat: best.p.lat, lng: best.p.lng, d: best.d });
    });
    assign(bunkers, 'bunker');
    assign(waters, 'water');
    list.forEach(h => {
      h.out.hazards.sort((a, b) => a.d - b.d);
      h.out.hazards = h.out.hazards.slice(0, 8).map(z => ({ id: z.id, type: z.type, lat: z.lat, lng: z.lng }));
      stats.bunkers += h.out.hazards.filter(z => z.type === 'bunker').length;
      stats.water += h.out.hazards.filter(z => z.type === 'water').length;
    });
    for (let n = 1; n <= 18; n++) if (!byN[n]) stats.missing.push(n);
    return { holes: list.map(h => h.out), stats };
  }

  /* The name part of the course that is safe to search for. */
  function coreName(name) {
    const base = String(name).replace(/[^A-Za-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
    const core = base.replace(/\b(golf|club|course|country|resort|links|the)\b/gi, ' ').replace(/\s+/g, ' ').trim();
    return core || base;
  }

  function query(name, around) {
    const head = '[out:json][timeout:40];';
    const feats = a => `(way["golf"="hole"]${a};way["golf"="green"]${a};way["golf"="bunker"]${a};relation["golf"="bunker"]${a};way["golf"="water_hazard"]${a};way["golf"="lateral_water_hazard"]${a};way["natural"="water"]${a};relation["natural"="water"]${a};);out geom;`;
    if (around) return head + feats(`(around:2200,${around.lat.toFixed(5)},${around.lng.toFixed(5)})`);
    const n = coreName(name).replace(/"/g, '');
    return head + `(way["leisure"="golf_course"]["name"~"${n}",i];relation["leisure"="golf_course"]["name"~"${n}",i];)->.c;.c map_to_area->.a;` + feats('(area.a)');
  }

  /* Best-effort reader for OpenGolfAPI course details: its field names are not documented,
     so this looks for several likely names and only accepts sensible values. */
  function parseOGA(detail) {
    const first = (o, keys) => { for (const k of keys) if (o && o[k] != null && o[k] !== '') return o[k]; return null; };
    const out = { holes: {}, tees: [] };
    const holes = Array.isArray(detail && detail.holes) ? detail.holes : [];
    holes.forEach((h, i) => {
      const n = parseInt(first(h, ['hole', 'hole_number', 'number', 'num', 'hole_num']) ?? (i + 1), 10);
      const par = parseInt(first(h, ['par']), 10), hcp = parseInt(first(h, ['handicap', 'hcp', 'stroke_index', 'si', 'handicap_index']), 10);
      if (n >= 1 && n <= 18) out.holes[n] = { par: par >= 3 && par <= 6 ? par : null, hcp: hcp >= 1 && hcp <= 18 ? hcp : null };
    });
    const tees = Array.isArray(detail && detail.tees) ? detail.tees : [];
    tees.forEach(t => {
      const name = first(t, ['name', 'tee_name', 'tee', 'color']);
      const slope = parseFloat(first(t, ['slope', 'slope_rating']));
      const rating = parseFloat(first(t, ['rating', 'course_rating']));
      if (name && slope >= 55 && slope <= 155 && rating >= 55 && rating <= 85) out.tees.push({ name: String(name), slope: Math.round(slope), rating });
    });
    return out;
  }

  const api = { parse, query, coreName, parseOGA, centroid, greenShape };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OSM = api;
})(typeof self !== 'undefined' ? self : this);
