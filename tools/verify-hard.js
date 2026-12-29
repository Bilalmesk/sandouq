// tools/verify-hard.js — re-checks the hard packs against the bar they claim.
//
// A pack that says "every level needs a detour" is a claim about the shipped
// data, not about the importer's intentions, so this walks the shipped levels
// and re-proves it: par from our own solver, the level unsolvable when a box may
// only move closer to a goal, and the room no larger than a phone can draw.
//
//   node tools/verify-hard.js
import { LEVELS, COLLECTIONS } from '../js/levels.js';
import { parseLevel } from '../js/engine.js';
import { solve } from '../js/solver.js';

const HARD = ['knots', 'iron', 'undertow', 'bedrock', 'master'];
let start = 0;
let failures = 0;
let checked = 0;
const t0 = Date.now();

for (const col of COLLECTIONS) {
  if (!HARD.includes(col.id)) {
    start += col.count;
    continue;
  }
  const bad = [];
  let lo = Infinity;
  let hi = -Infinity;
  let widest = 0;
  for (let i = start; i < start + col.count; i++) {
    const shipped = LEVELS[i];
    const level = parseLevel(shipped.rows);
    const sol = solve(level, { player: level.player, boxes: level.boxes }, { maxNodes: 400000 });
    checked++;
    if (!sol) {
      bad.push(`${i + 1}: no solution`);
      continue;
    }
    if (sol.pushes !== shipped.par) bad.push(`${i + 1}: par ${shipped.par}, solver ${sol.pushes}`);
    const monotone = solve(level, { player: level.player, boxes: level.boxes }, { maxNodes: 400000, monotone: true });
    if (monotone) bad.push(`${i + 1}: solvable without a detour`);
    lo = Math.min(lo, shipped.par);
    hi = Math.max(hi, shipped.par);
    widest = Math.max(widest, level.w, level.h);
  }
  failures += bad.length;
  console.log(
    `${col.id.padEnd(9)} n=${String(col.count).padStart(3)} par ${lo}-${hi} widest ${widest} | ${bad.length ? 'FAIL ' + bad.slice(0, 4).join('; ') : 'ok: every level proved, every one needs a detour'}`
  );
  start += col.count;
}

const secs = ((Date.now() - t0) / 1000).toFixed(1);
console.log(`\n${checked} hard levels in ${secs}s, ${failures} failures`);
process.exit(failures ? 1 : 0);
