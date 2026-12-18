/* Screens: Play, Courses, Bag, Stats, More. The hole map is in hole.js. */
const UI = { tab: 'play', courseId: null, statsTab: 'rounds', editBag: false, pickCourse: null, pickTee: null };
const $ = s => document.querySelector(s);
const A = {};      // click actions
const CHG = {};    // change/input actions

/* ---------- helpers ---------- */
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.hidden = true; }, 2400);
}
const fmtDate = ts => new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const shortDate = ts => new Date(ts).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' });
const toParStr = n => n === 0 ? 'E' : (n > 0 ? '+' + n : String(n));
const num = v => { const n = parseFloat(v); return isFinite(n) ? n : null; };
const round0 = v => Math.round(v);
const clubTbl = () => GC.clubTable(S.bag, S.rounds, S.settings.blendK);
const mappedCount = c => c.holes.filter(h => h.center && h.tee).length;

function openSheet(html) {
  $('#sheet').innerHTML = html;
  $('#sheetwrap').hidden = false;
  $('#sheet').scrollTop = 0;
}
function closeSheet() { $('#sheetwrap').hidden = true; $('#sheet').innerHTML = ''; }
A.closeSheet = () => closeSheet();

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const fn = A[el.dataset.act];
  if (fn) fn(el, e);
});
document.addEventListener('change', e => {
  const el = e.target.closest('[data-chg]');
  if (el && CHG[el.dataset.chg]) CHG[el.dataset.chg](el, e);
});

/* ---------- tabs ---------- */
function go(tab) {
  UI.tab = tab;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  render();
}
A.tab = el => { UI.courseId = null; go(el.dataset.tab); };

function render() {
  const v = $('#view');
  const fn = { play: renderPlay, courses: renderCourses, bag: renderBag, stats: renderStats, more: renderMore }[UI.tab];
  v.innerHTML = fn();
  v.scrollTop = 0;
}
function rerender() { const st = $('#view').scrollTop; $('#view').innerHTML = ({ play: renderPlay, courses: renderCourses, bag: renderBag, stats: renderStats, more: renderMore })[UI.tab](); $('#view').scrollTop = st; }

/* ---------- PLAY ---------- */
function renderPlay() {
  const ar = activeRound();
  let h = `<header class="top"><h1>Caddy</h1></header>`;
  const noDist = S.bag.some(c => c.name !== 'Putter' && !(c.typical > 0));
  if (noDist) h += `<div class="card note" data-act="tab" data-tab="bag"><b>Enter your club distances</b><span>Type a typical distance for each club once. The caddy then updates them from every round and suggests a club.</span><i>Set up ›</i></div>`;

  if (ar) {
    const t = GC.roundTotals(ar);
    h += `<div class="card"><div class="label">Round in progress</div><h2>${esc(ar.courseName)}</h2>
      <p class="muted">${esc(ar.teeName)} tees · started ${fmtDate(ar.startedAt)}</p>
      <div class="big">${t.holes ? t.score : '–'}<small>${t.holes ? toParStr(t.toPar) + ' thru ' + t.holes : 'no scores yet'}</small></div>
      <div class="row"><button class="btn primary" data-act="resumeRound">Resume · hole ${ar.cur}</button>
      <button class="btn" data-act="finishRound">Finish</button></div></div>`;
    return h;
  }

  if (!S.courses.length) return h + `<div class="card"><p>Add a course first.</p><button class="btn primary" data-act="tab" data-tab="courses">Go to Courses</button></div>`;
  const course = courseById(UI.pickCourse) || courseById(S.lastCourseId) || S.courses[0];
  UI.pickCourse = course.id;
  let tee = course.tees.find(t => t.name === UI.pickTee) || course.tees.find(t => t.name === S.lastTee) || course.tees[0];
  UI.pickTee = tee ? tee.name : null;

  h += `<div class="card"><div class="label">Who's Playing?</div>
    <label class="field"><span>Course</span><select data-chg="pickCourse">${S.courses.map(c => `<option value="${c.id}" ${c.id === course.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
    <div class="field"><span>Game format</span><div class="static">Stroke Play</div></div>
    <div class="label sp">${esc(S.settings.player)} · ${S.settings.hcpIndex ?? '–'} Hcp</div>
    <div class="teelist">${course.tees.map(t => `<button class="tee ${tee && t.name === tee.name ? 'on' : ''}" data-act="pickTee" data-name="${esc(t.name)}">
        <span class="dot" style="background:${t.color || '#fff'}"></span><b>${esc(t.name)}</b><em>${t.slope}/${t.rating}</em><i class="chk"></i></button>`).join('')}</div>
    ${mappedCount(course) < 18 ? `<p class="muted small">${mappedCount(course)} of 18 holes mapped on this course. Unmapped holes show no distances. Map them in Courses.</p>` : ''}
    <button class="btn primary wide" data-act="startRound" ${tee ? '' : 'disabled'}>Play Golf</button></div>`;
  return h;
}
CHG.pickCourse = el => { UI.pickCourse = el.value; UI.pickTee = null; rerender(); };
A.pickTee = el => { UI.pickTee = el.dataset.name; rerender(); };
A.startRound = () => {
  const course = courseById(UI.pickCourse);
  const tee = course && course.tees.find(t => t.name === UI.pickTee);
  if (!course || !tee) return;
  const r = newRound(course, tee);
  openHole({ courseId: course.id, n: 1, roundId: r.id, mode: 'play' });
};
A.resumeRound = () => {
  const r = activeRound(); if (!r) return;
  openHole({ courseId: r.courseId, n: r.cur || 1, roundId: r.id, mode: 'play' });
};

function finishRoundById(id) {
  const r = roundById(id); if (!r) return;
  const others = S.rounds.filter(x => x.id !== r.id && x.status === 'done');
  const before = GC.clubTable(S.bag, others, S.settings.blendK);
  r.status = 'done'; r.finishedAt = Date.now();
  if (S.activeRoundId === r.id) S.activeRoundId = null;
  const after = GC.clubTable(S.bag, S.rounds.filter(x => x.status === 'done'), S.settings.blendK);
  const obs = GC.clubObservations([r]);
  r.updates = after.map((a, i) => ({ name: a.name, before: before[i].value, after: a.value,
      shots: (obs[a.name] || []).filter(y => GC.inRange(S.bag[i].typical, y)).length }))
    .filter(u => u.shots > 0 && u.after);
  save();
  return r;
}
A.finishRound = () => {
  const r = activeRound(); if (!r) return;
  openSheet(`<h3>Finish round?</h3><p class="muted">${GC.roundTotals(r).holes} of 18 holes scored. You can't add more scores after finishing.</p>
    <div class="row"><button class="btn" data-act="closeSheet">Keep playing</button><button class="btn primary" data-act="finishRoundYes" data-id="${r.id}">Finish round</button></div>`);
};
A.finishRoundYes = el => {
  const r = finishRoundById(el.dataset.id);
  closeHole();
  UI.tab = 'stats'; UI.statsTab = 'rounds';
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === 'stats'));
  render();
  showRound(r.id, true);
};

/* ---------- COURSES ---------- */
function renderCourses() {
  const c = courseById(UI.courseId);
  if (c) return renderCourseDetail(c);
  let h = `<header class="top"><h1>Courses</h1><button class="btn small" data-act="addCourse">+ Add</button></header>
    <p class="muted pad">Map each hole once: tap the tee, green front/center/back and hazards on the satellite map. Then the caddy gives live yardages.</p>`;
  h += S.courses.map(c => `<div class="card click" data-act="openCourse" data-id="${c.id}"><h2>${esc(c.name)}</h2>
      <div class="bar"><i style="width:${mappedCount(c) / 18 * 100}%"></i></div>
      <p class="muted">${mappedCount(c)} of 18 holes mapped · ${c.tees.length} tee${c.tees.length === 1 ? '' : 's'}</p></div>`).join('');
  return h;
}
A.openCourse = el => { UI.courseId = el.dataset.id; rerender(); };
A.backCourses = () => { UI.courseId = null; rerender(); };
A.addCourse = () => openSheet(`<h3>Add course</h3><label class="field"><span>Course name</span><input id="newCourse" type="text" placeholder="e.g. Cinco Ranch Golf Club"></label>
  <div class="row"><button class="btn" data-act="closeSheet">Cancel</button><button class="btn primary" data-act="addCourseYes">Add</button></div>`);
A.addCourseYes = () => {
  const name = $('#newCourse').value.trim(); if (!name) return;
  const c = { id: uid(), name, teesDefault: true, tees: [{ name: 'White', color: '#ffffff', slope: 113, rating: 70.0 }], holes: blankHoles() };
  S.courses.push(c); save(); closeSheet(); UI.courseId = c.id; rerender();
};

function renderCourseDetail(c) {
  let h = `<header class="top"><button class="btn small" data-act="backCourses">‹ Courses</button><h1 class="sm">${esc(c.name)}</h1></header>
    <div class="card"><div class="label">Tees</div><p class="muted small">Slope and rating are used for your handicap differential. Check them on the scorecard.</p>
    ${c.tees.map((t, i) => `<div class="teeedit"><span class="dot" style="background:${t.color || '#fff'}"></span>
      <input class="in name" value="${esc(t.name)}" data-chg="teeField" data-i="${i}" data-f="name">
      <input class="in" type="number" inputmode="numeric" value="${t.slope}" data-chg="teeField" data-i="${i}" data-f="slope" aria-label="Slope">
      <input class="in" type="number" inputmode="decimal" step="0.1" value="${t.rating}" data-chg="teeField" data-i="${i}" data-f="rating" aria-label="Rating">
      <button class="x" data-act="delTee" data-i="${i}" aria-label="Remove tee">×</button></div>`).join('')}
    <div class="teeedit hdr"><span></span><span class="name">Name</span><span>Slope</span><span>Rating</span><span></span></div>
    <button class="btn small" data-act="addTee">+ Add tee</button></div>
    ${importCard(c)}
    <div class="card"><div class="label">Holes</div><p class="muted small">Tap a hole to map it. Green = mapped.</p>
    <div class="holegrid">${c.holes.map(hl => `<button class="${hl.tee && hl.center ? 'done' : ''}" data-act="editHole" data-n="${hl.n}"><b>${hl.n}</b><small>Par ${hl.par}</small></button>`).join('')}</div></div>
    <div class="card"><div class="label">Offline maps</div><p class="muted small">Course cell coverage can be poor. Save the map pictures for mapped holes to this phone while you're on Wi-Fi.</p>
    <button class="btn" data-act="preloadMaps" data-id="${c.id}">Save maps for offline</button><p id="preMsg" class="muted small"></p></div>
    <div class="card"><button class="btn danger" data-act="delCourse" data-id="${c.id}">Delete course</button></div>`;
  return h;
}
CHG.teeField = el => {
  const c = courseById(UI.courseId), t = c.tees[+el.dataset.i], f = el.dataset.f;
  if (f === 'name') t.name = el.value.trim() || t.name; else { const v = num(el.value); if (v != null) t[f] = v; }
  c.teesDefault = false;
  save();
};
A.addTee = () => { const c = courseById(UI.courseId); c.tees.push({ name: 'New tee', color: '#888888', slope: 113, rating: 70 }); save(); rerender(); };
A.delTee = el => { const c = courseById(UI.courseId); if (c.tees.length > 1) { c.tees.splice(+el.dataset.i, 1); save(); rerender(); } else toast('A course needs at least one tee'); };
A.editHole = el => openHole({ courseId: UI.courseId, n: +el.dataset.n, mode: 'edit' });
A.delCourse = el => openSheet(`<h3>Delete this course?</h3><p class="muted">Its mapped holes are removed. Past rounds stay in Stats.</p>
  <div class="row"><button class="btn" data-act="closeSheet">Cancel</button><button class="btn danger" data-act="delCourseYes" data-id="${el.dataset.id}">Delete</button></div>`);
A.delCourseYes = el => { S.courses = S.courses.filter(c => c.id !== el.dataset.id); save(); closeSheet(); UI.courseId = null; UI.pickCourse = null; rerender(); };

/* ---------- BAG ---------- */
function renderBag() {
  const tbl = clubTbl();
  const ed = UI.editBag;
  let h = `<header class="top"><h1>Bag</h1><button class="btn small" data-act="toggleEditBag">${ed ? 'Done' : 'Edit clubs'}</button></header>
    <p class="muted pad">Type your typical distance for each club. After every finished round the caddy blends in your real GPS-tracked shots, so the numbers keep improving.</p>
    <div class="card list">`;
  h += tbl.map((t, i) => {
    const c = S.bag[i];
    if (c.name === 'Putter') return `<div class="clubrow"><b>${esc(c.name)}</b><span class="muted">no distance</span>${ed ? `<button class="x" data-act="delClub" data-id="${c.id}">×</button>` : ''}</div>`;
    const learned = t.n ? `${round0(t.avg)} avg · ${t.n} shot${t.n === 1 ? '' : 's'}` : 'no shots yet';
    return `<div class="clubrow ${c.half ? 'half' : ''}">
      <button class="nm" data-act="clubDetail" data-id="${c.id}"><b>${esc(c.name)}</b><small>${learned}</small></button>
      <input class="in dist" type="number" inputmode="numeric" placeholder="yds" value="${c.typical || ''}" data-chg="typical" data-id="${c.id}" aria-label="Typical distance for ${esc(c.name)}">
      <span class="caddy ${t.n ? 'live' : ''}">${t.value ? round0(t.value) : '–'}</span>
      ${ed ? `<button class="x" data-act="delClub" data-id="${c.id}">×</button>` : ''}</div>`;
  }).join('');
  h += `<div class="clubrow hdr"><span>Club</span><span class="in dist">Typical</span><span class="caddy">Caddy</span></div></div>`;
  if (ed) h += `<div class="card"><label class="field"><span>Add a club</span><input id="newClub" type="text" placeholder="e.g. 52° or 52° ½"></label><button class="btn" data-act="addClub">Add club</button></div>`;
  h += `<div class="card"><label class="field"><span>How much your typical number counts: <b>${S.settings.blendK}</b> shots</span>
    <input type="range" min="1" max="10" value="${S.settings.blendK}" data-chg="blendK"></label>
    <p class="muted small">Lower = the caddy trusts your tracked shots sooner. Higher = it sticks with your typical number longer. The Caddy column is what's used for club suggestions.</p></div>`;
  return h;
}
A.toggleEditBag = () => { UI.editBag = !UI.editBag; rerender(); };
CHG.typical = el => { const c = S.bag.find(b => b.id === el.dataset.id); c.typical = num(el.value); if (c.typical <= 0) c.typical = null; save(); rerender(); };
CHG.blendK = el => { S.settings.blendK = +el.value; save(); rerender(); };
A.delClub = el => { S.bag = S.bag.filter(c => c.id !== el.dataset.id); save(); rerender(); };
A.addClub = () => {
  const name = $('#newClub').value.trim(); if (!name) return;
  if (S.bag.some(c => c.name.toLowerCase() === name.toLowerCase())) return toast('That club already exists');
  const putter = S.bag.findIndex(c => c.name === 'Putter');
  S.bag.splice(putter < 0 ? S.bag.length : putter, 0, { id: uid(), name, typical: null, half: name.includes('½') });
  save(); rerender();
};

/* Every measured distance for a club, newest first, with a way to exclude bad ones. */
function clubShotList(name) {
  const out = [];
  S.rounds.forEach(r => {
    const byHole = {};
    (r.shots || []).forEach(s => { (byHole[s.hole] = byHole[s.hole] || []).push(Object.assign({}, s, { skipOrig: !!s.skip, skip: false })); });
    Object.keys(byHole).forEach(hn => {
      GC.shotDistances(byHole[hn]).forEach(d => {
        if (d.club !== name) return;
        const orig = byHole[hn].find(s => s.id === d.id);
        out.push({ roundId: r.id, shotId: d.id, yds: d.yds, t: orig.t, hole: +hn, skip: orig.skipOrig, date: r.startedAt, course: r.courseName });
      });
    });
    // shots flagged skip are filtered out by shotDistances only when skip=true on the copy; we reset above so they show here
  });
  return out.sort((a, b) => b.t - a.t);
}
A.clubDetail = el => {
  const c = S.bag.find(b => b.id === el.dataset.id);
  const list = clubShotList(c.name);
  const row = GC.clubTable([c], S.rounds, S.settings.blendK)[0];
  openSheet(`<h3>${esc(c.name)}</h3>
    <div class="kv"><div><small>Typical (yours)</small><b>${c.typical || '–'}</b></div><div><small>Measured avg</small><b>${row.avg ? round0(row.avg) : '–'}</b></div><div><small>Caddy uses</small><b>${row.value ? round0(row.value) : '–'}</b></div></div>
    ${list.length ? `<div class="label sp">Tracked shots</div><div class="list">${list.slice(0, 40).map(s => { const out = !GC.inRange(c.typical, s.yds); return `<div class="shotrow ${s.skip || out ? 'off' : ''}">
      <span>${round0(s.yds)} yds</span><small>${shortDate(s.date)} · hole ${s.hole}${out ? ' · ignored, far from typical' : ''}</small>
      <button class="btn small" data-act="toggleSkip" data-r="${s.roundId}" data-s="${s.shotId}" data-club="${c.id}">${s.skip ? 'Include' : 'Exclude'}</button></div>`; }).join('')}</div>
      <p class="muted small">Shots more than about 40% away from your typical distance are ignored automatically (layups, chips, mis-hits). You can also exclude any shot by hand.</p>` : `<p class="muted">No tracked shots yet. Log shots with the Shot button during a round.</p>`}
    <button class="btn wide" data-act="closeSheet">Close</button>`);
};
A.toggleSkip = el => {
  const r = roundById(el.dataset.r), s = r.shots.find(x => x.id === el.dataset.s);
  s.skip = !s.skip; save();
  A.clubDetail({ dataset: { id: el.dataset.club } });
};

/* ---------- STATS ---------- */
function renderStats() {
  const done = S.rounds.filter(r => r.status === 'done' || GC.roundTotals(r).holes > 0);
  let h = `<header class="top"><h1>Stats</h1></header><div class="seg">${['rounds', 'overview', 'trends'].map(k => `<button class="${UI.statsTab === k ? 'on' : ''}" data-act="statsTab" data-k="${k}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div>`;
  if (!done.length) return h + `<div class="card"><p>No rounds yet. Play a round and your stats show up here.</p></div>`;
  if (UI.statsTab === 'rounds') h += statsRounds(done);
  else if (UI.statsTab === 'overview') h += statsOverview(done);
  else h += statsTrends(done);
  return h;
}
A.statsTab = el => { UI.statsTab = el.dataset.k; rerender(); };

function statsRounds(done) {
  return done.slice().sort((a, b) => b.startedAt - a.startedAt).map(r => {
    const t = GC.roundTotals(r);
    return `<div class="card click" data-act="showRound" data-id="${r.id}"><div class="split"><div><h2>${esc(r.courseName)}</h2><p class="muted">${fmtDate(r.startedAt)} · ${esc(r.teeName)}${r.status === 'active' ? ' · in progress' : ''}</p></div>
      <div class="score"><b>${t.holes ? t.score : '–'}</b><small>${t.holes ? toParStr(t.toPar) : ''}</small></div></div>
      <p class="muted small">${t.holes} holes${t.puttHoles ? ' · ' + t.putts + ' putts' : ''}${t.girOf ? ' · GIR ' + t.gir + '/' + t.girOf : ''}</p></div>`;
  }).join('');
}
A.showRound = el => showRound(el.dataset.id);

function scorecardTable(r) {
  const row = hl => {
    const g = GC.girOf(hl);
    const d = hl.score != null ? hl.score - hl.par : null;
    return `<tr><td>${hl.n}</td><td>${hl.par}</td><td class="sc ${d == null ? '' : d < 0 ? 'under' : d === 0 ? 'even' : 'over'}">${hl.score ?? '–'}</td><td>${hl.putts ?? '–'}</td>
      <td>${hl.par > 3 ? ({ hit: '✓', left: '←', right: '→' }[hl.fw] || '–') : ''}</td><td>${g == null ? '–' : g ? '✓' : '·'}</td><td>${hl.pen || ''}</td></tr>`;
  };
  const t = GC.roundTotals(r);
  return `<table class="card-tbl"><thead><tr><th>#</th><th>Par</th><th>Score</th><th>Putts</th><th>FW</th><th>GIR</th><th>Pen</th></tr></thead><tbody>${r.holes.map(row).join('')}</tbody>
    <tfoot><tr><td>Tot</td><td>${t.par}</td><td>${t.score}</td><td>${t.putts}</td><td>${t.fwOf ? t.fw + '/' + t.fwOf : ''}</td><td>${t.girOf ? t.gir + '/' + t.girOf : ''}</td><td>${t.pen || ''}</td></tr></tfoot></table>`;
}

function showRound(id, justFinished) {
  const r = roundById(id); if (!r) return;
  const t = GC.roundTotals(r), diff = GC.differential(r);
  const upd = (r.updates || []);
  openSheet(`<h3>${justFinished ? 'Round saved' : esc(r.courseName)}</h3><p class="muted">${esc(r.courseName)} · ${fmtDate(r.startedAt)} · ${esc(r.teeName)} tees</p>
    <div class="kv"><div><small>Score</small><b>${t.score}</b></div><div><small>To par</small><b>${toParStr(t.toPar)}</b></div><div><small>Putts</small><b>${t.puttHoles ? t.putts : '–'}</b></div>${diff != null ? `<div><small>Differential</small><b>${diff}</b></div>` : ''}</div>
    ${upd.length ? `<div class="label sp">Club distances updated</div><div class="list">${upd.map(u => `<div class="shotrow"><b>${esc(u.name)}</b><small>${u.shots} shot${u.shots === 1 ? '' : 's'}</small><span>${u.before ? round0(u.before) + ' → ' : ''}<b>${round0(u.after)}</b></span></div>`).join('')}</div>` : ''}
    <div class="scroll-x">${scorecardTable(r)}</div>
    <div class="row sp"><button class="btn danger" data-act="delRound" data-id="${r.id}">Delete round</button><button class="btn primary" data-act="closeSheet">Close</button></div>`);
}
A.delRound = el => openSheet(`<h3>Delete this round?</h3><p class="muted">Its scores and tracked shots are removed, and club distances are recalculated.</p>
  <div class="row"><button class="btn" data-act="closeSheet">Cancel</button><button class="btn danger" data-act="delRoundYes" data-id="${el.dataset.id}">Delete</button></div>`);
A.delRoundYes = el => { S.rounds = S.rounds.filter(r => r.id !== el.dataset.id); if (S.activeRoundId === el.dataset.id) S.activeRoundId = null; save(); closeSheet(); rerender(); };

const pct = (a, b) => b ? Math.round(a / b * 100) + '%' : '–';

function statsOverview(done) {
  const o = GC.overall(done);
  const diffs = done.slice().sort((a, b) => a.startedAt - b.startedAt).map(GC.differential).filter(d => d != null);
  const est = GC.handicapEstimate(diffs);
  const per18 = v => o.holes ? v * 18 / o.holes : 0;
  const overPar = per18(o.score - o.par), extraP = per18(o.extraPutts), pen = per18(o.pen);
  const other = Math.max(0, overPar - extraP - pen);
  const maxBar = Math.max(1, extraP, pen, other);
  const bar = (label, v, cls) => `<div class="hb"><span>${label}</span><div><i class="${cls}" style="width:${Math.min(100, v / maxBar * 100)}%"></i></div><b>${v.toFixed(1)}</b></div>`;
  const dist = o.dist, dTot = Math.max(1, dist.eagle + dist.birdie + dist.par + dist.bogey + dist.double);
  const seg = (k, c, l) => dist[k] ? `<i class="${c}" style="width:${dist[k] / dTot * 100}%" title="${l}">${dist[k]}</i>` : '';
  return `<div class="grid2">
    <div class="stat"><small>Rounds</small><b>${o.rounds}</b></div>
    <div class="stat"><small>Avg score (18)</small><b>${o.holes ? (o.score / o.holes * 18).toFixed(1) : '–'}</b></div>
    <div class="stat"><small>Best 18</small><b>${o.bestScore ?? '–'}</b></div>
    <div class="stat"><small>Est. index</small><b>${est ?? '–'}</b></div>
    <div class="stat"><small>Fairways</small><b>${pct(o.fw, o.fwOf)}</b></div>
    <div class="stat"><small>Greens in reg</small><b>${pct(o.gir, o.girOf)}</b></div>
    <div class="stat"><small>Putts / round</small><b>${o.puttHoles ? (o.putts / o.puttHoles * 18).toFixed(1) : '–'}</b></div>
    <div class="stat"><small>Scrambling</small><b>${pct(o.upDown, o.upDownOf)}</b></div></div>
    <p class="muted small pad">Index is an estimate from your 18-hole rounds, not an official handicap${est != null ? '' : '. Needs 3 full rounds.'}</p>
    <div class="card"><div class="label">Scoring mix</div><div class="stack">${seg('eagle', 'c-eagle', 'Eagle')}${seg('birdie', 'c-birdie', 'Birdie')}${seg('par', 'c-par', 'Par')}${seg('bogey', 'c-bogey', 'Bogey')}${seg('double', 'c-double', 'Double+')}</div>
      <div class="legend"><span><i class="c-eagle"></i>Eagle+</span><span><i class="c-birdie"></i>Birdie</span><span><i class="c-par"></i>Par</span><span><i class="c-bogey"></i>Bogey</span><span><i class="c-double"></i>Double+</span></div></div>
    <div class="card"><div class="label">Average vs par by hole type</div>
      ${[3, 4, 5].map(p => { const b = o.byPar[p]; return `<div class="split line"><span>Par ${p}s</span><b>${b.n ? toParStr(Math.round(b.over / b.n * 100) / 100 === 0 ? 0 : +(b.over / b.n).toFixed(2)) : '–'}</b></div>`; }).join('')}</div>
    <div class="card"><div class="label">Where your strokes go (per 18 holes)</div>
      ${bar('Over par', Math.max(0, overPar), 'c-bogey')}${bar('Extra putts', extraP, 'c-double')}${bar('Penalties', pen, 'c-eagle')}${bar('Everything else', other, 'c-par')}
      <p class="muted small">Extra putts = putts beyond 2 per hole. "Everything else" is driving, approach and short game together.</p></div>`;
}

function svgLine(pts, opt) {
  opt = opt || {};
  const w = 340, h = 150, pl = 34, pr = 10, pt = 14, pb = 24;
  if (!pts.length) return '';
  const ys = pts.map(p => p.v);
  let lo = Math.min(...ys), hi = Math.max(...ys);
  if (lo === hi) { lo -= 1; hi += 1; }
  const padv = (hi - lo) * 0.15; lo -= padv; hi += padv;
  const X = i => pl + (pts.length === 1 ? (w - pl - pr) / 2 : i * (w - pl - pr) / (pts.length - 1));
  const Y = v => pt + (hi - v) / (hi - lo) * (h - pt - pb);
  const f = opt.fmt || (v => Math.round(v * 10) / 10);
  const line = pts.map((p, i) => `${X(i).toFixed(1)},${Y(p.v).toFixed(1)}`).join(' ');
  return `<svg viewBox="0 0 ${w} ${h}" class="chart" role="img" aria-label="${esc(opt.label || '')}">
    <line x1="${pl}" y1="${Y(hi - padv)}" x2="${w - pr}" y2="${Y(hi - padv)}" class="grid"/><line x1="${pl}" y1="${Y(lo + padv)}" x2="${w - pr}" y2="${Y(lo + padv)}" class="grid"/>
    <text x="${pl - 4}" y="${Y(hi - padv) + 4}" text-anchor="end">${f(hi - padv)}</text><text x="${pl - 4}" y="${Y(lo + padv) + 4}" text-anchor="end">${f(lo + padv)}</text>
    ${pts.length > 1 ? `<polyline points="${line}" fill="none" class="ln"/>` : ''}
    ${pts.map((p, i) => `<circle cx="${X(i)}" cy="${Y(p.v)}" r="3.5" class="pt"/>`).join('')}
    <text x="${pl}" y="${h - 6}" text-anchor="start">${esc(pts[0].label)}</text>${pts.length > 1 ? `<text x="${w - pr}" y="${h - 6}" text-anchor="end">${esc(pts[pts.length - 1].label)}</text>` : ''}
    <text x="${X(pts.length - 1)}" y="${Y(pts[pts.length - 1].v) - 8}" text-anchor="${pts.length > 1 ? 'end' : 'middle'}" class="lastv">${f(pts[pts.length - 1].v)}</text></svg>`;
}

function statsTrends(done) {
  const rs = done.slice().sort((a, b) => a.startedAt - b.startedAt);
  const mk = fn => rs.map(r => { const v = fn(r, GC.roundTotals(r)); return v == null ? null : { label: shortDate(r.startedAt), v }; }).filter(Boolean);
  const scale = (t, v) => t.holes ? v * 18 / t.holes : null;
  const charts = [
    ['Score vs par (per 18)', mk((r, t) => t.holes ? +(scale(t, t.toPar)).toFixed(1) : null)],
    ['Putts per 18', mk((r, t) => t.puttHoles ? +(t.putts * 18 / t.puttHoles).toFixed(1) : null)],
    ['Greens in regulation %', mk((r, t) => t.girOf ? Math.round(t.gir / t.girOf * 100) : null)],
    ['Fairways hit %', mk((r, t) => t.fwOf ? Math.round(t.fw / t.fwOf * 100) : null)],
    ['Penalties per 18', mk((r, t) => t.holes ? +(t.pen * 18 / t.holes).toFixed(1) : null)]
  ];
  const diffs = rs.map(r => { const d = GC.differential(r); return d == null ? null : { label: shortDate(r.startedAt), v: d }; }).filter(Boolean);
  if (diffs.length) charts.push(['Handicap differential', diffs]);
  return charts.map(([title, pts]) => `<div class="card"><div class="label">${title}</div>${pts.length ? svgLine(pts, { label: title }) : '<p class="muted small">Not enough data yet.</p>'}</div>`).join('');
}

/* ---------- MORE ---------- */
function renderMore() {
  return `<header class="top"><h1>More</h1></header>
  <div class="card"><div class="label">Player</div>
    <label class="field"><span>Name</span><input type="text" value="${esc(S.settings.player)}" data-chg="player"></label>
    <label class="field"><span>Handicap index</span><input type="number" inputmode="decimal" step="0.1" value="${S.settings.hcpIndex ?? ''}" data-chg="hcpIndex"></label></div>
  <div class="card"><div class="label">Backup</div><p class="muted small">Everything is stored on this phone only. Export a backup file now and then, especially before clearing Safari data or changing phones.</p>
    <div class="row"><button class="btn" data-act="exportData">Export backup</button><label class="btn file">Import backup<input type="file" accept=".json,application/json" data-chg="importData" hidden></label></div></div>
  <div class="card"><div class="label">Good to know</div><ul class="tips">
    <li>Allow Location for this site in Safari, and set it to <b>While Using</b>.</li><li>Keep the app open during the round. Phones pause GPS in the background.</li>
    <li>Map tiles come from Esri and need data, unless you saved the maps offline.</li><li>Wind and elevation need a data connection. Elevation is approximate.</li></ul></div>
  <div class="card"><button class="btn danger" data-act="resetAll">Erase all data</button></div>`;
}
CHG.player = el => { S.settings.player = el.value.trim() || S.settings.player; save(); };
CHG.hcpIndex = el => { S.settings.hcpIndex = num(el.value); save(); };
A.exportData = async () => {
  const json = JSON.stringify(S, null, 1);
  const name = 'golf-caddy-backup-' + new Date().toISOString().slice(0, 10) + '.json';
  try {
    const file = new File([json], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
};
CHG.importData = el => {
  const f = el.files[0]; if (!f) return;
  const rd = new FileReader();
  rd.onload = () => {
    try { const o = JSON.parse(rd.result); if (!o.v || !o.courses) throw 0; S = migrate(o); save(); toast('Backup restored'); render(); }
    catch (e) { toast('That file is not a Caddy backup'); }
  };
  rd.readAsText(f);
};
A.resetAll = () => openSheet(`<h3>Erase everything?</h3><p class="muted">All courses, rounds and club distances on this phone are deleted. Export a backup first if you might want them.</p>
  <div class="row"><button class="btn" data-act="closeSheet">Cancel</button><button class="btn danger" data-act="resetYes">Erase</button></div>`);
A.resetYes = () => { S = seed(); save(); closeSheet(); render(); };
