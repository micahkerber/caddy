/* Pure logic for the golf caddy: distances, plays-like, club blending, stats.
   Works in the browser (global GC) and in Node (module.exports) so it can be tested. */
(function (root) {
  const YD = 1.0936133;
  const FT_PER_M = 3.28084;
  const rad = d => d * Math.PI / 180;
  const deg = r => r * 180 / Math.PI;

  function distM(a, b) {
    const R = 6371008.8;
    const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
  }
  const distYd = (a, b) => distM(a, b) * YD;

  function bearing(a, b) {
    const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
    const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
    return (deg(Math.atan2(y, x)) + 360) % 360;
  }

  function offsetPoint(p, bearingDeg, meters) {
    const R = 6371008.8, br = rad(bearingDeg), d = meters / R;
    const lat1 = rad(p.lat), lng1 = rad(p.lng);
    const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(br));
    const lng2 = lng1 + Math.atan2(Math.sin(br) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
    return { lat: deg(lat2), lng: deg(lng2) };
  }

  /* Component of the wind along the shot line. windFrom = direction the wind comes FROM (deg).
     Positive result = headwind, negative = tailwind. */
  function headwind(windFromDeg, mph, shotBearing) {
    return mph * Math.cos(rad(windFromDeg - shotBearing));
  }

  /* elevDiffFt: green minus player (positive = uphill). headMph: positive head, negative tail.
     Rules of thumb: 3 ft of rise = about 1 yd; 1% per mph of headwind, 0.5% per mph of tailwind. */
  function playsLike(yds, elevDiffFt, headMph) {
    const elev = (elevDiffFt || 0) / 3;
    const hm = headMph || 0;
    const wind = hm >= 0 ? yds * 0.01 * hm : yds * 0.005 * hm;
    return { total: yds + elev + wind, elev, wind };
  }

  /* Combine a typical distance you typed in with what your rounds show.
     Your typical number counts as k "virtual shots". */
  function blendDistance(typical, observed, k) {
    k = k == null ? 3 : k;
    const n = observed.length;
    const sum = observed.reduce((a, b) => a + b, 0);
    const hasT = typical > 0;
    if (!n && !hasT) return null;
    if (!hasT) return { value: sum / n, n, avg: sum / n };
    if (!n) return { value: typical, n: 0, avg: null };
    return { value: (typical * k + sum) / (k + n), n, avg: sum / n };
  }

  /* Distances of full shots on one hole: the distance from where a shot was hit
     to where the next shot was hit. Putts and the last shot of a hole give none. */
  function shotDistances(shots) {
    const s = shots.slice().sort((a, b) => a.t - b.t);
    const out = [];
    for (let i = 0; i < s.length - 1; i++) {
      const a = s[i], b = s[i + 1];
      if (a.club === 'Putter' || a.skip) continue;
      if (a.lat == null || b.lat == null) continue;
      const d = distYd(a, b);
      if (d < 8 || d > 400) continue;
      out.push({ id: a.id, club: a.club, yds: d });
    }
    return out;
  }

  /* All measured distances per club across rounds, oldest first. */
  function clubObservations(rounds) {
    const map = {};
    rounds.slice().sort((a, b) => a.startedAt - b.startedAt).forEach(r => {
      const byHole = {};
      (r.shots || []).forEach(s => { (byHole[s.hole] = byHole[s.hole] || []).push(s); });
      Object.keys(byHole).forEach(h => {
        shotDistances(byHole[h]).forEach(d => { (map[d.club] = map[d.club] || []).push(d.yds); });
      });
    });
    return map;
  }

  /* A measured shot far from your typical number is usually a layup, chip, punch or mis-hit,
     so it is left out of the average. Without a typical number, everything counts. */
  function inRange(typical, y) {
    return !(typical > 0) || (y >= typical * 0.6 && y <= typical * 1.4);
  }

  /* Distance the caddy uses for each club: typical blended with recent measured shots. */
  function clubTable(bag, rounds, k, recentN) {
    recentN = recentN || 40;
    const obs = clubObservations(rounds);
    return bag.map(c => {
      const all = (obs[c.name] || []).filter(y => inRange(c.typical, y));
      const recent = all.slice(-recentN);
      const b = c.name === 'Putter' ? null : blendDistance(c.typical, recent, k);
      return { name: c.name, typical: c.typical || null, n: recent.length, avg: b ? b.avg : null, value: b ? b.value : null };
    });
  }

  /* Pick the shortest club that still covers the distance; if none, the longest. */
  function suggestClub(table, target) {
    const c = table.filter(t => t.value).sort((a, b) => a.value - b.value);
    if (!c.length || !(target > 0)) return null;
    const hit = c.find(t => t.value >= target - 2);
    return hit || c[c.length - 1];
  }

  /* ---------- Round statistics ---------- */
  const isScored = h => h.score != null;

  function girOf(h) {
    if (h.gir != null) return h.gir;
    if (h.score != null && h.putts != null) return (h.score - h.putts) <= (h.par - 2);
    return null;
  }

  function resultName(score, par) {
    const d = score - par;
    if (score === 1) return 'Hole in one';
    if (d <= -3) return 'Albatross';
    if (d === -2) return 'Eagle';
    if (d === -1) return 'Birdie';
    if (d === 0) return 'Par';
    if (d === 1) return 'Bogey';
    if (d === 2) return 'Double bogey';
    return '+' + d;
  }

  function roundTotals(r) {
    const scored = r.holes.filter(isScored);
    const score = scored.reduce((a, h) => a + h.score, 0);
    const par = scored.reduce((a, h) => a + h.par, 0);
    const putted = r.holes.filter(h => isScored(h) && h.putts != null);
    const girH = scored.map(girOf).filter(g => g != null);
    const fwH = scored.filter(h => h.par > 3 && ['hit', 'left', 'right'].includes(h.fw));
    return {
      holes: scored.length, score, par, toPar: score - par,
      putts: putted.reduce((a, h) => a + h.putts, 0), puttHoles: putted.length,
      pen: scored.reduce((a, h) => a + (h.pen || 0), 0),
      gir: girH.filter(Boolean).length, girOf: girH.length,
      fw: fwH.filter(h => h.fw === 'hit').length, fwOf: fwH.length
    };
  }

  function differential(r) {
    const t = roundTotals(r);
    if (t.holes < 18 || !r.slope || !r.rating) return null;
    return Math.round((t.score - r.rating) * 113 / r.slope * 10) / 10;
  }

  /* Estimated index from the last 20 differentials (WHS rules, simplified; not official). */
  function handicapEstimate(diffs) {
    const d = diffs.slice(-20);
    const n = d.length;
    if (n < 3) return null;
    let use, adj = 0;
    if (n === 3) { use = 1; adj = -2; }
    else if (n === 4) { use = 1; adj = -1; }
    else if (n === 5) use = 1;
    else if (n === 6) { use = 2; adj = -1; }
    else if (n <= 8) use = 2;
    else if (n <= 11) use = 3;
    else if (n <= 14) use = 4;
    else if (n <= 16) use = 5;
    else if (n <= 18) use = 6;
    else if (n === 19) use = 7;
    else use = 8;
    const best = d.slice().sort((a, b) => a - b).slice(0, use);
    const avg = best.reduce((a, b) => a + b, 0) / use + adj;
    return Math.round(avg * 0.96 * 10) / 10;
  }

  function overall(rounds) {
    const o = {
      rounds: rounds.length, holes: 0, score: 0, par: 0, putts: 0, puttHoles: 0, pen: 0,
      gir: 0, girOf: 0, fw: 0, fwOf: 0, upDown: 0, upDownOf: 0,
      byPar: { 3: { n: 0, over: 0 }, 4: { n: 0, over: 0 }, 5: { n: 0, over: 0 } },
      dist: { eagle: 0, birdie: 0, par: 0, bogey: 0, double: 0 }, fullRounds: 0, bestScore: null, extraPutts: 0
    };
    rounds.forEach(r => {
      const t = roundTotals(r);
      o.holes += t.holes; o.score += t.score; o.par += t.par; o.putts += t.putts; o.puttHoles += t.puttHoles;
      o.pen += t.pen; o.gir += t.gir; o.girOf += t.girOf; o.fw += t.fw; o.fwOf += t.fwOf;
      if (t.holes === 18) { o.fullRounds++; if (o.bestScore == null || t.score < o.bestScore) o.bestScore = t.score; }
      r.holes.filter(isScored).forEach(h => {
        const d = h.score - h.par;
        const bp = o.byPar[h.par]; if (bp) { bp.n++; bp.over += d; }
        if (d <= -2) o.dist.eagle++; else if (d === -1) o.dist.birdie++; else if (d === 0) o.dist.par++;
        else if (d === 1) o.dist.bogey++; else o.dist.double++;
        if (h.putts != null) o.extraPutts += Math.max(0, h.putts - 2);
        if (girOf(h) === false) { o.upDownOf++; if (h.score <= h.par) o.upDown++; }
      });
    });
    return o;
  }

  const api = { YD, FT_PER_M, distM, distYd, bearing, offsetPoint, headwind, playsLike, blendDistance,
    shotDistances, clubObservations, inRange, clubTable, suggestClub, girOf, resultName, roundTotals, differential,
    handicapEstimate, overall };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GC = api;
})(typeof self !== 'undefined' ? self : this);
