// tools/gen.js — builds js/levels.js.
//
// Two sources of levels:
//  1. tools/microban.txt, if present: David W. Skinner's Microban set, which he
//     allows to be distributed freely with credit (see levels/CREDITS.md).
//  2. Generated packs: levels are built backwards from a solved position by
//     pulling boxes off their goals, so every one is solvable by construction.
//     Each candidate is then run through the push-optimal solver, and only
//     levels whose optimal push count lands in the tier's band are kept. The
//     solver output doubles as the level's par.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { parseLevel } from '../js/engine.js';
import { solve } from '../js/solver.js';
import { mkdirSync } from 'node:fs';

const CACHE = new URL('./.cache/', import.meta.url).pathname;
mkdirSync(CACHE, { recursive: true });

function loadCache(id) {
  try {
    return JSON.parse(readFileSync(CACHE + id + '.json', 'utf8'));
  } catch {
    return null;
  }
}

function saveCache(id, items) {
  writeFileSync(CACHE + id + '.json', JSON.stringify(items));
}


const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TIERS = [
  { id: 'start', quota: 50, boxes: [2, 3], par: [3, 6], size: [[6, 5], [9, 7]], seed: 101, nodes: 40000 },
  { id: 'steady', quota: 50, boxes: [3, 4], par: [7, 11], size: [[7, 5], [10, 8]], seed: 202, nodes: 60000 },
  { id: 'tricky', quota: 50, boxes: [4, 5], par: [12, 17], size: [[8, 6], [11, 8]], seed: 303, nodes: 80000 },
  { id: 'deep', quota: 40, boxes: [6, 7], par: [18, 24], size: [[8, 6], [11, 8]], seed: 404, nodes: 90000 },
  { id: 'master', quota: 0, boxes: [5, 6], par: [25, 60], size: [[10, 7], [13, 9]], seed: 505, nodes: 260000 },
];

const DEADLINE = Number(process.env.GEN_DEADLINE || 60) * 1000 + Date.now();
const outOfTime = () => Date.now() > DEADLINE;

const randInt = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];

function makeRoom(rng, w, h) {
  const g = [];
  for (let y = 0; y < h; y++) {
    const row = [];
    for (let x = 0; x < w; x++) row.push(y === 0 || x === 0 || y === h - 1 || x === w - 1 ? '#' : ' ');
    g.push(row);
  }
  const blobs = Math.floor(rng() * 3);
  for (let i = 0; i < blobs; i++) {
    const bw = randInt(rng, 1, 2);
    const bh = randInt(rng, 1, 2);
    const x0 = randInt(rng, 1, Math.max(1, w - 2 - bw));
    const y0 = randInt(rng, 1, Math.max(1, h - 2 - bh));
    for (let yy = y0; yy < y0 + bh; yy++) {
      for (let xx = x0; xx < x0 + bw; xx++) {
        if (yy < 1 || xx < 1 || yy > h - 2 || xx > w - 2) continue;
        g[yy][xx] = '#';
        g[h - 1 - yy][w - 1 - xx] = '#';
      }
    }
  }
  return g;
}

function floorCells(g) {
  const h = g.length;
  const w = g[0].length;
  const out = [];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) if (g[y][x] !== '#') out.push(y * w + x);
  return { cells: out, w, h };
}

function connected(g) {
  const { cells, w, h } = floorCells(g);
  if (!cells.length) return false;
  const seen = new Set([cells[0]]);
  const stack = [cells[0]];
  while (stack.length) {
    const c = stack.pop();
    const cx = c % w;
    const cy = (c - cx) / w;
    for (let d = 0; d < 4; d++) {
      const nx = cx + DX[d];
      const ny = cy + DY[d];
      if (nx < 1 || ny < 1 || nx > w - 2 || ny > h - 2) continue;
      if (g[ny][nx] === '#') continue;
      const nc = ny * w + nx;
      if (seen.has(nc)) continue;
      seen.add(nc);
      stack.push(nc);
    }
  }
  return seen.size === cells.length;
}

/** Pull boxes off their goals; the reverse of this walk is a valid solution. */
function reverseWalk(rng, g, start, steps) {
  const h = g.length;
  const w = g[0].length;
  const state = { player: start.player, boxes: new Set(start.boxes), pulls: start.pulls || 0 };
  for (let i = 0; i < steps; i++) {
    const px = state.player % w;
    const py = (state.player - px) / w;
    const pulls = [];
    const walks = [];
    for (let d = 0; d < 4; d++) {
      const bx = px + DX[d];
      const by = py + DY[d];
      if (bx < 1 || by < 1 || bx > w - 2 || by > h - 2) continue;
      if (g[by][bx] === '#') continue;
      const bcell = by * w + bx;
      if (!state.boxes.has(bcell)) {
        walks.push(d);
        continue;
      }
      const rx = px - DX[d];
      const ry = py - DY[d];
      if (rx < 1 || ry < 1 || rx > w - 2 || ry > h - 2) continue;
      if (g[ry][rx] === '#') continue;
      if (state.boxes.has(ry * w + rx)) continue;
      pulls.push(d);
    }
    let act = -1;
    let isPull = false;
    if (pulls.length && (walks.length === 0 || rng() < 0.86)) {
      act = pick(rng, pulls);
      isPull = true;
    } else if (walks.length) {
      act = pick(rng, walks);
    } else {
      continue;
    }
    const px2 = state.player % w;
    const py2 = (state.player - px2) / w;
    if (isPull) {
      const bcell = (py2 + DY[act]) * w + (px2 + DX[act]);
      state.boxes.delete(bcell);
      state.boxes.add(py2 * w + px2);
      state.player = (py2 - DY[act]) * w + (px2 - DX[act]);
      state.pulls++;
    } else {
      state.player = (py2 + DY[act]) * w + (px2 + DX[act]);
    }
  }
  return state;
}

function toRows(g, goals, boxes, player) {
  const h = g.length;
  const w = g[0].length;
  const rows = [];
  for (let y = 0; y < h; y++) {
    let row = '';
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (g[y][x] === '#') {
        row += '#';
        continue;
      }
      const goal = goals.has(i);
      const box = boxes.has(i);
      if (box) row += goal ? '*' : '$';
      else if (i === player) row += goal ? '+' : '@';
      else row += goal ? '.' : ' ';
    }
    rows.push(row);
  }
  return rows;
}

/** Distinct boxes that the solver's push chain actually moves. */
function boxesMoved(level, start, chain) {
  const boxes = new Map();
  for (const b of start.boxes) boxes.set(b, boxes.size);
  const moved = new Set();
  for (const step of chain) {
    const id = boxes.get(step.boxFrom);
    if (id === undefined) return -1;
    const to = step.boxFrom + DY[step.dir] * level.w + DX[step.dir];
    boxes.delete(step.boxFrom);
    boxes.set(to, id);
    moved.add(id);
  }
  return moved.size;
}

function canonical(rows) {
  const h = rows.length;
  const w = Math.max(...rows.map((r) => r.length));
  const pad = (r) => r + ' '.repeat(w - r.length);
  const mirrorX = rows.map((r) => pad(r).split('').reverse().join(''));
  const mirrorY = rows.slice().reverse().map(pad);
  const both = mirrorY.map((r) => r.split('').reverse().join(''));
  const key = (rs) =>
    rs
      .map((r) => r.replace(/[@+]/g, '').replace(/\$/g, 'b').replace(/\*/g, 'B'))
      .join('/');
  return [rows.map(pad), mirrorX, mirrorY, both].map(key).sort()[0];
}

function generatedTier(tier, seen) {
  const cached = loadCache(tier.id) || [];
  if (cached.length >= tier.quota) {
    for (const it of cached) seen.add(canonical(it.rows));
    console.log(`  ${tier.id}: ${cached.length} levels from cache`);
    return cached;
  }
  // A new pass starts a fresh random stream but keeps what earlier passes found,
  // so an interrupted run continues instead of restarting.
  const pass = cached.length ? Math.ceil(cached.length / 5) + 1 : 1;
  const rng = mulberry32(tier.seed + pass * 7919);
  const out = cached.slice();
  for (const it of out) seen.add(canonical(it.rows));
  let rooms = 0;
  let solves = 0;
  const t0 = Date.now();
  while (out.length < tier.quota && rooms < 6000 && !outOfTime()) {
    rooms++;
    const w = randInt(rng, tier.size[0][0], tier.size[1][0]);
    const h = randInt(rng, tier.size[0][1], tier.size[1][1]);
    const g = makeRoom(rng, w, h);
    const { cells } = floorCells(g);
    if (cells.length < w * h * 0.5) continue;
    if (!connected(g)) continue;
    const k = randInt(rng, tier.boxes[0], tier.boxes[1]);
    if (cells.length < k + 2) continue;
    const shuffled = cells.slice();
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    const goalCells = shuffled.slice(0, k);
    const goals = new Set(goalCells);
    const free = shuffled.slice(k);
    if (!free.length) continue;
    let walk = { player: pick(rng, free), boxes: new Set(goalCells), pulls: 0 };
    const roomStart = Date.now();
    for (let chunk = 0; chunk < 40; chunk++) {
      if (outOfTime() || Date.now() - roomStart > 4500) break;
      walk = reverseWalk(rng, g, walk, k * 2 + 4);
      // A pull becomes a push when the walk is reversed, so the optimal push
      // count can never exceed the number of pulls. Skip solving until the walk
      // is deep enough to reach the band at all: that is where the time went.
      // par is never more than the pull count, and usually well under it, so
      // only spend a solve when the walk is in the window where the band is
      // actually reachable. Everything else is a wasted search.
      if (walk.pulls < tier.par[0] || walk.pulls > tier.par[1] + 8) continue;
      let bad = false;
      for (const b of walk.boxes) if (goals.has(b)) { bad = true; break; }
      if (bad || goals.has(walk.player)) continue;
      const rows = toRows(g, goals, walk.boxes, walk.player);
      const key = canonical(rows);
      if (seen.has(key)) continue;
      const level = parseLevel(rows);
      const sol = solve(level, { player: level.player, boxes: level.boxes }, { maxNodes: tier.nodes });
      solves++;
      if (!sol) continue;
      if (sol.pushes > tier.par[1]) break;
      if (sol.pushes < tier.par[0]) continue;
      if (boxesMoved(level, { boxes: level.boxes }, sol.chain) !== k) continue;
      seen.add(key);
      out.push({ rows, par: sol.pushes, boxes: k, parMoves: sol.moves });
      saveCache(tier.id, out);
      break;
    }
    if (rooms % 200 === 0) {
      console.log(`    ${tier.id}: ${out.length}/${tier.quota}, ${rooms} rooms, ${solves} solves, ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    }
  }
  saveCache(tier.id, out);
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(
    `  ${tier.id}: ${out.length}/${tier.quota} in ${rooms} rooms (${secs}s)` +
      (out.length ? `, par ${Math.min(...out.map((l) => l.par))}-${Math.max(...out.map((l) => l.par))}` : '')
  );
  return out;
}

/** Microban text file: "Level N" headings separated by blank lines. */
function readMicroban(path) {
  if (!existsSync(path)) return [];
  const text = readFileSync(path, 'utf8');
  const chunks = text.split(/^\s*Level\s+\d+\s*$/m).slice(1);
  const levels = [];
  for (const chunk of chunks) {
    const rows = chunk
      .split(/\r?\n/)
      .map((r) => r.replace(/\s+$/, ''))
      .filter((r) => r.length);
    if (!rows.length) continue;
    const level = parseLevel(rows);
    if (!level.boxes.length || level.boxes.length !== level.goals.reduce((a, b) => a + b, 0)) continue;
    if (level.player < 0) continue;
    levels.push({ rows, boxes: level.boxes.length });
  }
  return levels;
}

const COLLECTION_META = {
  microban: { en: 'Microban', ar: 'ميكروبان', by: 'David W. Skinner' },
  start: { en: 'First Steps', ar: 'خطوات أولى' },
  steady: { en: 'Steady Hands', ar: 'أيادٍ ثابتة' },
  tricky: { en: 'Tricky Turns', ar: 'منعطفات' },
  deep: { en: 'Deep Cuts', ar: 'أعماق' },
  master: { en: 'Mastery', ar: 'إتقان' },
};

function writeLevelsFile(collections, levels) {
  const body = levels
    .map((l) => `  { par: ${l.par}, boxes: ${l.boxes}, rows: [${l.rows.map((r) => JSON.stringify(r)).join(', ')}] }`)
    .join(',\n');
  const cols = collections
    .map((c) => `  { id: ${JSON.stringify(c.id)}, count: ${c.count}, ordered: ${JSON.stringify(c.ordered)}, name: { en: ${JSON.stringify(c.name.en)}, ar: ${JSON.stringify(c.name.ar)} }${c.by ? `, by: ${JSON.stringify(c.by)}` : ''} }`)
    .join(',\n');
  writeFileSync(new URL('../js/levels.js', import.meta.url).pathname, `// levels.js - generated by tools/gen.js. Do not edit by hand.
// ${levels.length} levels. Every level is solvable: js/solver.js re-checks each
// one in tools/verify.js, and \`par\` is the push-optimal solution it found.
export const COLLECTIONS = [
${cols},
];

export const LEVELS = [
${body},
];
`);
}

function main() {
  const seen = new Set();
  const collections = [];
  const levels = [];

  const microbanRaw = readMicroban(new URL('./microban.txt', import.meta.url).pathname);
  if (microbanRaw.length) {
    console.log(`microban: ${microbanRaw.length} levels parsed`);
    let items = loadCache('microban') || [];
    if (items.length) console.log(`  microban: ${items.length} levels from cache`);
    for (const lv of items.length ? [] : microbanRaw) {
      const level = parseLevel(lv.rows);
      const sol = solve(level, { player: level.player, boxes: level.boxes }, { maxNodes: 120000 });
      if (!sol) {
        console.log(`  microban level ${items.length + 1}: no solution found, skipped`);
        continue;
      }
      items.push({ rows: lv.rows, par: sol.pushes, boxes: lv.boxes, parMoves: sol.moves });
    }
    saveCache('microban', items);
    if (items.length) {
      const meta = COLLECTION_META.microban;
      collections.push({ id: 'microban', name: { en: meta.en, ar: meta.ar }, by: meta.by, count: items.length, ordered: 'authored' });
      for (const it of items) levels.push(it);
    }
  } else {
    console.log('microban: not present, generating only');
  }

  for (const tier of TIERS) {
    const items = generatedTier(tier, seen);
    items.sort((a, b) => a.par - b.par || a.parMoves - b.parMoves || a.boxes - b.boxes);
    const meta = COLLECTION_META[tier.id];
    collections.push({ id: tier.id, name: { en: meta.en, ar: meta.ar }, count: items.length, ordered: 'difficulty' });
    for (const it of items) levels.push(it);
  }

  writeLevelsFile(collections, levels);
  const body = levels
    .map((l) => `  { par: ${l.par}, boxes: ${l.boxes}, rows: [${l.rows.map((r) => JSON.stringify(r)).join(', ')}] }`)
    .join(',\n');
  const cols = collections
    .map((c) => `  { id: ${JSON.stringify(c.id)}, count: ${c.count}, ordered: ${JSON.stringify(c.ordered)}, name: { en: ${JSON.stringify(c.name.en)}, ar: ${JSON.stringify(c.name.ar)} }${c.by ? `, by: ${JSON.stringify(c.by)}` : ''} }`)
    .join(',\n');

  const file = `// levels.js — generated by tools/gen.js. Do not edit by hand.
// ${levels.length} levels. Every level is solvable; \`par\` is the push-optimal
// solution length found by js/solver.js, which tools/verify.js re-checks in CI.
export const COLLECTIONS = [
${cols},
];

export const LEVELS = [
${body},
];
`;
  writeFileSync(new URL('../js/levels.js', import.meta.url).pathname, file);
  console.log(`\nwrote js/levels.js: ${levels.length} levels, ${collections.length} collections`);
  const byPar = levels.reduce((acc, l) => {
    acc[l.par] = (acc[l.par] || 0) + 1;
    return acc;
  }, {});
  console.log('par histogram:', JSON.stringify(byPar));
}

main();
