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
  { id: 'warmup', quota: 30, capMin: 4, boxes: [1, 2], par: [1, 3], size: [[5, 4], [7, 5]], seed: 1111, nodes: 30000 },
  { id: 'going', quota: 55, boxes: [2, 3], par: [4, 6], size: [[6, 5], [8, 6]], seed: 2222, nodes: 40000 },
  { id: 'thinking', quota: 55, boxes: [3, 3], par: [7, 9], size: [[7, 5], [9, 7]], seed: 3333, nodes: 60000 },
  { id: 'sharper', quota: 55, boxes: [3, 4], par: [10, 13], size: [[8, 6], [10, 8]], seed: 4444, nodes: 80000 },
  { id: 'tricky', quota: 55, boxes: [4, 4], par: [14, 17], size: [[8, 6], [11, 8]], seed: 5555, nodes: 90000 },
  { id: 'deep', quota: 35, room: 'lattice', boxes: [5, 5], par: [18, 24], size: [[11, 11], [14, 14]], seed: 6666, nodes: 150000 },
  { id: 'steep', quota: 35, room: 'lat', rs: 3, boxes: [5, 6], par: [25, 32], size: [[13, 13], [17, 17]], seed: 7777, nodes: 250000, roomMs: 20000 },
  { id: 'summit', quota: 25, room: 'lat', rs: 3, boxes: [6, 7], par: [30, 42], size: [[15, 15], [17, 17]], seed: 7778, nodes: 500000, roomMs: 25000 },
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

/** A corridor maze: one-cell-wide passages, the shape that makes a long push
    count unavoidable rather than optional. */
function makeMazeRoom(rng, w, h) {
  const g = [];
  for (let y = 0; y < h; y++) {
    const row = [];
    for (let x = 0; x < w; x++) row.push('#');
    g.push(row);
  }
  const stack = [[1, 1]];
  g[1][1] = ' ';
  const steps = [[0, 2], [2, 0], [0, -2], [-2, 0]];
  while (stack.length) {
    const [x, y] = stack[stack.length - 1];
    const cand = [];
    for (const [dx, dy] of steps) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 1 || ny < 1 || nx > w - 2 || ny > h - 2) continue;
      if (g[ny][nx] === ' ') continue;
      cand.push([nx, ny, dx, dy]);
    }
    if (!cand.length) {
      stack.pop();
      continue;
    }
    const [nx, ny, dx, dy] = cand[Math.floor(rng() * cand.length)];
    g[y + dy / 2][x + dx / 2] = ' ';
    g[ny][nx] = ' ';
    stack.push([nx, ny]);
  }
  // a few loops so the maze is not a single path with no choices
  const loops = 1 + Math.floor(rng() * 4);
  for (let i = 0; i < loops; i++) {
    const x = 1 + Math.floor(rng() * (w - 2));
    const y = 1 + Math.floor(rng() * (h - 2));
    if (g[y][x] !== '#') continue;
    const horiz = g[y][x - 1] === ' ' && g[y][x + 1] === ' ';
    const vert = g[y - 1][x] === ' ' && g[y + 1][x] === ' ';
    if (horiz || vert) g[y][x] = ' ';
  }
  return g;
}

/** Rooms `rs` cells wide joined by doorways of the same width, laid out on a
    lattice. Two-wide rooms leave a box only one lane; three-wide rooms give it
    room to turn inside a room, so a box can be routed across many rooms without
    the room itself becoming a dead end. */
function makeLatticeRoomN(rng, w, h, rs = 2) {
  const g = [];
  for (let y = 0; y < h; y++) {
    const row = [];
    for (let x = 0; x < w; x++) row.push('#');
    g.push(row);
  }
  const stride = rs + 1;
  const nx = Math.floor((w - 1) / stride);
  const ny = Math.floor((h - 1) / stride);
  if (nx < 2 || ny < 2) return g;
  const roomX = (i) => 1 + i * stride;
  const roomY = (j) => 1 + j * stride;
  const carveRoom = (i, j) => {
    for (let dy = 0; dy < rs; dy++) for (let dx = 0; dx < rs; dx++) g[roomY(j) + dy][roomX(i) + dx] = ' ';
  };
  const seen = new Set(['0,0']);
  const stack = [[0, 0]];
  carveRoom(0, 0);
  while (stack.length) {
    const [i, j] = stack[stack.length - 1];
    const opts = [];
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ni = i + di;
      const nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= nx || nj >= ny) continue;
      if (seen.has(ni + ',' + nj)) continue;
      opts.push([ni, nj, di, dj]);
    }
    if (!opts.length) {
      stack.pop();
      continue;
    }
    const [ni, nj, di, dj] = opts[Math.floor(rng() * opts.length)];
    // doorway: the whole stride-wide gap between the two rooms
    if (di === 1) for (let dy = 0; dy < rs; dy++) for (let dx = 0; dx < stride - rs + rs; dx++) { const x = roomX(i) + dx; if (x < roomX(ni)) g[roomY(j) + dy][x] = ' '; }
    else if (di === -1) for (let dy = 0; dy < rs; dy++) for (let dx = 0; dx < stride - rs + rs; dx++) { const x = roomX(ni) + dx; if (x < roomX(i)) g[roomY(j) + dy][x] = ' '; }
    else if (dj === 1) for (let dy = 0; dy < stride - rs + rs; dy++) for (let dx = 0; dx < rs; dx++) { const y = roomY(j) + dy; if (y < roomY(nj)) g[y][roomX(i) + dx] = ' '; }
    else for (let dy = 0; dy < stride - rs + rs; dy++) for (let dx = 0; dx < rs; dx++) { const y = roomY(nj) + dy; if (y < roomY(j)) g[y][roomX(i) + dx] = ' '; }
    carveRoom(ni, nj);
    seen.add(ni + ',' + nj);
    stack.push([ni, nj]);
  }
  // a few extra doorways so the lattice has loops, not one long corridor
  const loops = Math.floor(rng() * 3);
  for (let i = 0; i < loops; i++) {
    const ri = Math.floor(rng() * Math.max(1, nx - 1));
    const rj = Math.floor(rng() * Math.max(1, ny - 1));
    if (rng() < 0.5) for (let dy = 0; dy < rs; dy++) g[roomY(rj) + dy][roomX(ri) + rs] = ' ';
    else for (let dx = 0; dx < rs; dx++) g[roomY(rj) + rs][roomX(ri) + dx] = ' ';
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

/** Walking distance from every floor cell to the nearest goal, walls only. */
function goalDistance(g, goals) {
  const h = g.length;
  const w = g[0].length;
  const dist = new Int32Array(w * h).fill(-1);
  const queue = [];
  for (const c of goals) {
    dist[c] = 0;
    queue.push(c);
  }
  for (let i = 0; i < queue.length; i++) {
    const c = queue[i];
    const cx = c % w;
    const cy = (c - cx) / w;
    for (let d = 0; d < 4; d++) {
      const nx = cx + DX[d];
      const ny = cy + DY[d];
      if (nx < 1 || ny < 1 || nx > w - 2 || ny > h - 2) continue;
      if (g[ny][nx] === '#') continue;
      const nc = ny * w + nx;
      if (dist[nc] !== -1) continue;
      dist[nc] = dist[c] + 1;
      queue.push(nc);
    }
  }
  return dist;
}

/** Cells a box can never be pushed from into a goal, ignoring other boxes. */
function deadCells(g, goals) {
  const h = g.length;
  const w = g[0].length;
  const n = w * h;
  const live = new Uint8Array(n);
  const stack = [];
  for (const c of goals) {
    live[c] = 1;
    stack.push(c);
  }
  while (stack.length) {
    const c = stack.pop();
    const cx = c % w;
    const cy = (c - cx) / w;
    for (let d = 0; d < 4; d++) {
      const px = cx - DX[d];
      const py = cy - DY[d];
      if (px < 1 || py < 1 || px > w - 2 || py > h - 2) continue;
      if (g[py][px] === '#') continue;
      const p = py * w + px;
      if (live[p]) continue;
      const sx = cx - 2 * DX[d];
      const sy = cy - 2 * DY[d];
      if (sx < 1 || sy < 1 || sx > w - 2 || sy > h - 2) continue;
      if (g[sy][sx] === '#') continue;
      live[p] = 1;
      stack.push(p);
    }
  }
  const dead = new Uint8Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) dead[y * w + x] = g[y][x] === '#' ? 1 : live[y * w + x] ? 0 : 1;
  return dead;
}

/** Pull boxes off their goals; the reverse of this walk is a valid solution. */
function reverseWalk(rng, g, start, steps, dist, dead, goalsSet) {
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
      // The pulled box lands on the player's cell; refuse a cell it can never
      // leave, or the walk jams in a corner and never gets deep.
      if (dead && dead[py * w + px] && !goalsSet.has(py * w + px)) continue;
      pulls.push(d);
    }
    let act = -1;
    let isPull = false;
    if (pulls.length && (walks.length === 0 || rng() < 0.9)) {
      // Prefer the pull that carries a box furthest from its goal, and never
      // simply undo the previous pull. Random pulls produce walks whose
      // solutions collapse to a few pushes; this keeps the work real.
      let best = [];
      let bestScore = -Infinity;
      for (const d of pulls) {
        if (start.lastPull !== undefined && d === (start.lastPull + 2) % 4) continue;
        const boxCell = (py + DY[d]) * w + (px + DX[d]);
        const dest = py * w + px;
        const score = (dist ? dist[dest] : 0) - (dist ? dist[boxCell] : 0) + rng() * 0.4;
        if (score > bestScore + 1e-9) {
          bestScore = score;
          best = [d];
        } else if (Math.abs(score - bestScore) < 1e-9) {
          best.push(d);
        }
      }
      if (!best.length) best = pulls;
      act = pick(rng, best);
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
      state.lastPull = act;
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
  const why = { timeout: 0, shorter: 0, longer: 0, boxNotMoved: 0, accepted: 0 };
  const foundPars = [];
  const t0 = Date.now();
  while (out.length < tier.quota && rooms < 6000 && !outOfTime()) {
    rooms++;
    const w = randInt(rng, tier.size[0][0], tier.size[1][0]);
    const h = randInt(rng, tier.size[0][1], tier.size[1][1]);
    const g = tier.room === 'maze' ? makeMazeRoom(rng, w, h) : tier.room === 'lattice' ? makeLatticeRoomN(rng, w, h, 2) : tier.room === 'lat' ? makeLatticeRoomN(rng, w, h, tier.rs || 3) : makeRoom(rng, w, h);
    const { cells } = floorCells(g);
    // a corridor maze is roughly half walls, so the open-room density check
    // does not apply to it
    if (!connected(g)) continue;
    const k = randInt(rng, tier.boxes[0], tier.boxes[1]);
    if (cells.length < k + 2) continue;
    if (!tier.room && cells.length < Math.max(k + 3, w * h * 0.34)) continue;
    const shuffled = cells.slice();
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    const goalCells = shuffled.slice(0, k);
    const goals = new Set(goalCells);
    const dist = goalDistance(g, goals);
    const dead = deadCells(g, goals);
    const free = shuffled.slice(k);
    if (!free.length) continue;
    let walk = { player: pick(rng, free), boxes: new Set(goalCells), pulls: 0 };
    const roomStart = Date.now();
    for (let chunk = 0; chunk < 40; chunk++) {
      if (outOfTime() || Date.now() - roomStart > (tier.roomMs || 4500)) break;
      walk = reverseWalk(rng, g, walk, k * 2 + 4, dist, dead, goals);
      // A pull becomes a push when the walk is reversed, so the optimal push
      // count can never exceed the number of pulls. Skip solving until the walk
      // is deep enough to reach the band at all: that is where the time went.
      // par is never more than the pull count, and usually well under it, so
      // only spend a solve when the walk is in the window where the band is
      // actually reachable. Everything else is a wasted search.
      if (walk.pulls < tier.par[0] + 4 || walk.pulls > tier.par[1] + 14) continue;
      let bad = false;
      for (const b of walk.boxes) if (goals.has(b)) { bad = true; break; }
      if (bad || goals.has(walk.player)) continue;
      const rows = toRows(g, goals, walk.boxes, walk.player);
      const key = canonical(rows);
      if (seen.has(key)) continue;
      const level = parseLevel(rows);
      const sol = solve(level, { player: level.player, boxes: level.boxes }, { maxNodes: tier.nodes });
      solves++;
      if (!sol) { why.timeout++; continue; }
      foundPars.push(sol.pushes);
      if (sol.pushes > tier.par[1]) { why.longer++; break; }
      if (sol.pushes < tier.par[0]) { why.shorter++; continue; }
      if (boxesMoved(level, { boxes: level.boxes }, sol.chain) !== k) { why.boxNotMoved++; continue; }
      if (tier.capMin && sol.pushes === tier.par[0]) {
        const same = out.filter((l) => l.par === tier.par[0]).length;
        if (same >= tier.capMin) continue;
      }
      why.accepted++;
      seen.add(key);
      out.push({ rows, par: sol.pushes, boxes: k, parMoves: sol.moves });
      saveCache(tier.id, out);
      break;
    }
    if (process.env.GEN_DEBUG && rooms <= 3) {
      let deadCount = 0;
      for (let i = 0; i < dead.length; i++) if (dead[i]) deadCount++;
      console.log(`    [debug] ${w}x${h} cells=${cells.length} k=${k} pulls=${walk.pulls} dead=${deadCount}/${dead.length}`);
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
  console.log(
    `    ${tier.id} outcomes: ${solves} solves, accepted ${why.accepted}, solver gave up ${why.timeout}, solved under band ${why.shorter}, over band ${why.longer}, box untouched ${why.boxNotMoved}` +
      (foundPars.length ? `, pars seen ${Math.min(...foundPars)}-${Math.max(...foundPars)}` : '')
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
  warmup: { en: 'Warm Up', ar: 'تسخين' },
  going: { en: 'Getting Going', ar: 'بداية الجد' },
  thinking: { en: 'Thinking', ar: 'تفكير' },
  sharper: { en: 'Sharper', ar: 'أحدّ' },
  tricky: { en: 'Tricky Turns', ar: 'منعطفات' },
  deep: { en: 'Deep Cuts', ar: 'أعماق' },
  steep: { en: 'Steep', ar: 'مُنحدر' },
  summit: { en: 'Summit', ar: 'قمة' },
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

  // Original levels only. The Microban set was shipped at first and then
  // removed: it is the same collection the game we were pointed at uses, and the
  // ask was for levels of our own, not a copy of theirs.
  const microbanRaw = [];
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
