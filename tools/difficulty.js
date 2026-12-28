// tools/difficulty.js - measure how hard a level is, separately from how long it is.
//
// Push count says how far a box travels, not how hard the room is to think
// through: a 36-push level can be a long walk and a 10-push level can be a
// needle. Three things can be measured on every level with the solver we
// already have, and none of them is length:
//
//   opening   How many of the legal first pushes still lead to a solution. One
//             correct opening out of five means the player has to find it; five
//             out of five means any start works.
//   greedy    Whether a plausible naive strategy - always push the box that is
//             closest to a goal towards it, never plan ahead - solves the room,
//             and if it does, how far over par it goes. This is the "obvious
//             plan fails" test.
//   traps     Of the positions reachable within three pushes, how many are dead
//             (a box on a square it can never leave, or a 2x2 freeze). A room
//             where the tempting moves are dead ends is hard in a way par
//             cannot see.
import { readFileSync, writeFileSync } from 'node:fs';
import { LEVELS, COLLECTIONS } from '../js/levels.js';
import { parseLevel, DX, DY } from '../js/engine.js';
import { solve, playerPath, computeDead } from '../js/solver.js';

const key = (boxes, rep) => [...boxes].sort((a, b) => a - b).join(',') + '#' + rep;

/** Walking distance from a goal set, walls only. */
function distFrom(level, cells) {
  const { w, h, walls } = level;
  const d = new Int32Array(w * h).fill(-1);
  const q = [];
  for (const c of cells) { d[c] = 0; q.push(c); }
  for (let i = 0; i < q.length; i++) {
    const c = q[i], cx = c % w, cy = (c - cx) / w;
    for (let k = 0; k < 4; k++) {
      const nx = cx + DX[k], ny = cy + DY[k];
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const nc = ny * w + nx;
      if (walls[nc] || d[nc] !== -1) continue;
      d[nc] = d[c] + 1; q.push(nc);
    }
  }
  return d;
}

function legalFirstPushes(level, player, boxes) {
  const w = level.w;
  const boxSet = new Set(boxes);
  const out = [];
  // reachable cells for the player
  const seen = new Set([player]);
  const q = [player];
  for (let i = 0; i < q.length; i++) {
    const c = q[i], cx = c % w, cy = (c - cx) / w;
    for (let k = 0; k < 4; k++) {
      const nx = cx + DX[k], ny = cy + DY[k];
      if (nx < 0 || ny < 0 || nx >= w || ny >= level.h) continue;
      const nc = ny * w + nx;
      if (level.walls[nc] || boxSet.has(nc) || seen.has(nc)) continue;
      seen.add(nc); q.push(nc);
    }
  }
  const dead = computeDead(level);
  for (const c of seen) {
    const cx = c % w, cy = (c - cx) / w;
    for (let k = 0; k < 4; k++) {
      const bx = cx + DX[k], by = cy + DY[k];
      if (bx < 0 || by < 0 || bx >= w || by >= level.h) continue;
      const b = by * w + bx;
      if (!boxSet.has(b)) continue;
      const tx = bx + DX[k], ty = by + DY[k];
      if (tx < 0 || ty < 0 || tx >= w || ty >= level.h) continue;
      const t = ty * w + tx;
      if (level.walls[t] || boxSet.has(t)) continue;
      if (dead[t] && !level.goals[t]) continue;
      const nb = boxes.map((x) => (x === b ? t : x));
      out.push({ box: b, to: t, player: b, boxes: nb });
    }
  }
  return out;
}

/** Push the box nearest a goal towards it, one push at a time, no planning. */
function greedySolve(level, player, boxes, cap) {
  const w = level.w, h = level.h;
  const dead = computeDead(level);
  let cur = { player, boxes: [...boxes] };
  let pushes = 0;
  const goalCells = [];
  for (let i = 0; i < level.goals.length; i++) if (level.goals[i]) goalCells.push(i);
  const dist = distFrom(level, goalCells);
  for (let step = 0; step < cap; step++) {
    if (cur.boxes.every((b) => level.goals[b])) return { solved: true, pushes };
    // nearest box to any goal that is not already on one
    const order = cur.boxes
      .filter((b) => !level.goals[b])
      .map((b) => ({ b, d: dist[b] < 0 ? 1e9 : dist[b] }))
      .sort((x, y) => x.d - y.d);
    let moved = false;
    for (const { b } of order) {
      const bx = b % w, by = (b - bx) / w;
      for (let k = 0; k < 4; k++) {
        const tx = bx + DX[k], ty = by + DY[k];
        if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
        const t = ty * w + tx;
        if (level.walls[t] || cur.boxes.includes(t)) continue;
        if (dead[t] && !level.goals[t]) continue;
        if (dist[t] >= dist[b]) continue; // only pushes that shorten the distance
        const stand = by * w + bx - (DY[k] * w + DX[k]);
        const walk = playerPath(level, new Set(cur.boxes), cur.player, stand);
        if (!walk) continue;
        const nb = cur.boxes.map((x) => (x === b ? t : x));
        cur = { player: b, boxes: nb };
        pushes++;
        moved = true;
        break;
      }
      if (moved) break;
    }
    if (!moved) return { solved: false, pushes, reason: 'stuck' };
  }
  return { solved: false, pushes, reason: 'cap' };
}

/** Positions within `depth` pushes that are already lost. */
function trapDensity(level, player, boxes, depth) {
  const w = level.w;
  const dead = computeDead(level);
  let frontier = [{ player, boxes: [...boxes] }];
  const seen = new Set([key(boxes, player)]);
  let total = 0, trapped = 0;
  for (let d = 0; d < depth; d++) {
    const next = [];
    for (const st of frontier) {
      for (const mv of legalFirstPushes(level, st.player, st.boxes)) {
        total++;
        const k = key(mv.boxes, mv.player);
        if (seen.has(k)) continue;
        seen.add(k);
        // a box that can never reach a goal is a lost position
        const lost = mv.boxes.some((b) => dead[b] && !level.goals[b]);
        if (lost) trapped++;
        else next.push({ player: mv.player, boxes: mv.boxes });
      }
    }
    frontier = next;
    if (!frontier.length) break;
  }
  return { positions: total, trapped, density: total ? trapped / total : 0 };
}

// Results are cached per level: the measurement is a few hundred solves and a
// single run over the whole set does not fit in one go, so a rerun continues.
const CACHE = new URL('./.cache/difficulty.json', import.meta.url).pathname;
let cached = {};
try { cached = JSON.parse(readFileSync(CACHE, 'utf8')); } catch { cached = {}; }
const rows = [];
const args = process.argv.slice(2);
const budgetMs = Number((args.find((a) => a.startsWith('--budget=')) || '--budget=90').split('=')[1]) * 1000;
const started = Date.now();
const outOfTime = () => Date.now() - started > budgetMs;
let off = 0;
const packOf = [];
for (const c of COLLECTIONS) {
  for (let i = 0; i < c.count; i++) packOf.push(c.id);
}
for (let i = 0; i < LEVELS.length; i++) {
  if (cached[i] && cached[i].sampledOpenings !== undefined) { rows.push(cached[i]); continue; }
  if (outOfTime()) { console.log(`stopped at level ${i + 1} of ${LEVELS.length} (budget)`); break; }
  const level = parseLevel(LEVELS[i].rows);
  const start = { player: level.player, boxes: level.boxes };
  const firsts = legalFirstPushes(level, level.player, level.boxes);
  // Solvability of each opening, with a budget: a big room can take seconds to
  // prove, and the question here is only whether the obvious-looking push still
  // has a solution. Anything the budget cannot settle is counted as unknown
  // rather than folded into either answer.
  const sampled = firsts.slice(0, 4);
  let solvable = 0;
  let unknown = 0;
  for (const f of sampled) {
    const s = solve(level, { player: f.player, boxes: f.boxes }, { maxNodes: 12000 });
    if (s) solvable++;
    else unknown++;
  }
  const greedy = greedySolve(level, level.player, level.boxes, 600);
  const traps = trapDensity(level, level.player, level.boxes, 2);
  rows.push({
    level: i + 1,
    pack: packOf[i],
    par: LEVELS[i].par,
    boxes: LEVELS[i].boxes,
    openings: firsts.length,
    sampledOpenings: sampled.length,
    solvableOpenings: solvable,
    unknownOpenings: unknown,
    openingRatio: sampled.length ? solvable / sampled.length : 0,
    greedySolved: greedy.solved,
    greedyPushes: greedy.pushes,
    greedyOverPar: greedy.solved ? greedy.pushes - LEVELS[i].par : null,
    traps: traps.positions,
    trapped: traps.trapped,
    trapDensity: Number(traps.density.toFixed(3)),
  });
  cached[i] = rows[rows.length - 1];
  writeFileSync(CACHE, JSON.stringify(cached));
  if ((i + 1) % 25 === 0) console.log(`  ... ${i + 1}/${LEVELS.length}`);
}

writeFileSync(CACHE, JSON.stringify(cached));

const pct = (a, p) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
const summarise = (rs, label) => {
  const pars = rs.map((r) => r.par).sort((a, b) => a - b);
  const ratios = rs.map((r) => r.openingRatio).sort((a, b) => a - b);
  const fails = rs.filter((r) => !r.greedySolved).length;
  const dens = rs.map((r) => r.trapDensity).sort((a, b) => a - b);
  console.log(
    `${label.padEnd(9)} n=${String(rs.length).padStart(3)} par ${pars[0]}-${pars[pars.length - 1]}` +
      ` | opening ratio median ${pct(ratios, 0.5).toFixed(2)} p10 ${pct(ratios, 0.1).toFixed(2)}` +
      ` | greedy fails ${fails}/${rs.length}` +
      ` | trap density median ${pct(dens, 0.5).toFixed(2)}`
  );
};

console.log(`measured ${rows.length} of ${LEVELS.length} levels\n`);
for (const c of COLLECTIONS) summarise(rows.filter((r) => r.pack === c.id), c.id);

// Does the metric separate length from difficulty? Levels where greedy fails are
// the "obvious plan does not work" cases.
const greedyFails = rows.filter((r) => !r.greedySolved);
const byPar = {};
for (const r of rows) {
  const band = r.par <= 9 ? 'par 1-9' : r.par <= 17 ? 'par 10-17' : r.par <= 24 ? 'par 18-24' : 'par 25+';
  byPar[band] = byPar[band] || { n: 0, fails: 0, ratio: [] };
  byPar[band].n++;
  if (!r.greedySolved) byPar[band].fails++;
  byPar[band].ratio.push(r.openingRatio);
}
console.log('\nby par band:');
for (const [band, v] of Object.entries(byPar)) {
  const rs = v.ratio.sort((a, b) => a - b);
  console.log(`  ${band.padEnd(9)} n=${String(v.n).padStart(3)} greedy fails ${v.fails} (${Math.round((v.fails / v.n) * 100)}%) opening median ${pct(rs, 0.5).toFixed(2)}`);
}

console.log('\nshort but hard (par <= 14, greedy fails or only one opening):');
for (const r of rows.filter((r) => r.par <= 14 && (!r.greedySolved || r.solvableOpenings === 1)).slice(0, 12)) {
  console.log(`  level ${r.level} (${r.pack}) par ${r.par} boxes ${r.boxes} openings ${r.solvableOpenings}/${r.openings} greedy ${r.greedySolved ? 'solved +' + r.greedyOverPar : 'fails'} traps ${r.trapped}/${r.traps}`);
}
console.log('\nlong but easy (par >= 30, greedy solves and every opening works):');
for (const r of rows.filter((r) => r.par >= 30 && r.greedySolved && r.openingRatio === 1).slice(0, 12)) {
  console.log(`  level ${r.level} (${r.pack}) par ${r.par} boxes ${r.boxes} openings ${r.solvableOpenings}/${r.openings} greedy +${r.greedyOverPar} traps ${r.trapped}/${r.traps}`);
}
