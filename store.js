/* App state, saved on the phone in localStorage. */
const KEY = 'golfcaddy.v1';

const uid = () => Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* 14 clubs plus a half swing for each wedge. Typical distances start empty: you fill them in. */
const DEFAULT_BAG = [
  'Driver', '3W', '5W', '4H', '5i', '6i', '7i', '8i', '9i',
  'PW', 'PW ½', '56°', '56° ½', '58°', '58° ½', '60°', '60° ½', 'Putter'
].map(name => ({ id: uid(), name, typical: null, half: name.includes('½') }));

function blankHoles() {
  const holes = [];
  for (let i = 1; i <= 18; i++) holes.push({ n: i, par: 4, hcp: null, tee: null, front: null, center: null, back: null, hazards: [] });
  return holes;
}

function seed() {
  const greatwood = {
    id: uid(), name: 'Greatwood Golf Club',
    tees: [
      { name: 'Red', color: '#e8566a', slope: 138, rating: 67.2 },
      { name: 'White', color: '#ffffff', slope: 145, rating: 70.5 },
      { name: 'Blue', color: '#4a4cf5', slope: 149, rating: 72.1 },
      { name: 'Black', color: '#111111', slope: 152, rating: 74.0 }
    ],
    holes: blankHoles()
  };
  greatwood.holes[0].hcp = 15;
  const cinco = {
    id: uid(), name: 'Cinco Ranch Golf Club',
    teesDefault: true,
    tees: [{ name: 'White', color: '#ffffff', slope: 113, rating: 70.0 }],
    holes: blankHoles()
  };
  return {
    v: 1,
    settings: { player: 'Micah Kerber', hcpIndex: 8, blendK: 3 },
    bag: DEFAULT_BAG,
    courses: [greatwood, cinco],
    rounds: [],
    activeRoundId: null,
    lastCourseId: greatwood.id, lastTee: 'White'
  };
}

function migrate(o) {
  if (!o || !o.v) return seed();
  o.settings = Object.assign({ player: 'Micah Kerber', hcpIndex: 8, blendK: 3 }, o.settings);
  o.rounds = o.rounds || [];
  o.courses = o.courses || [];
  o.courses.forEach(c => { if (c.teesDefault === undefined) c.teesDefault = c.tees.length === 1 && c.tees[0].slope === 113 && c.tees[0].rating === 70; });
  o.bag = (o.bag && o.bag.length) ? o.bag : DEFAULT_BAG;
  return o;
}

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return migrate(JSON.parse(raw));
  } catch (e) { /* fall through to a fresh start */ }
  return seed();
}

let S = load();

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch (e) { if (typeof toast === 'function') toast('Could not save. Phone storage may be full.'); }
}

const courseById = id => S.courses.find(c => c.id === id);
const roundById = id => S.rounds.find(r => r.id === id);
const activeRound = () => S.activeRoundId ? roundById(S.activeRoundId) : null;

function newRound(course, tee) {
  const r = {
    id: uid(), courseId: course.id, courseName: course.name, teeName: tee.name,
    slope: tee.slope, rating: tee.rating, startedAt: Date.now(), finishedAt: null, status: 'active', cur: 1,
    holes: course.holes.map(h => ({ n: h.n, par: h.par, hcp: h.hcp, score: null, putts: null, fw: null, pen: 0, gir: null })),
    shots: [], updates: null
  };
  S.rounds.push(r);
  S.activeRoundId = r.id;
  S.lastCourseId = course.id; S.lastTee = tee.name;
  save();
  return r;
}
