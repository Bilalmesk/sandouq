// tools/verify.js — re-checks every shipped level: solve it, then replay the
// solver's own solution to prove the solution is legal. Run with `node
// tools/verify.js` (takes a few minutes on the full set) or `node tools/verify.js
// --sample 40` for a quick pass.
import { LEVELS, COLLECTIONS } from '../js/levels.js';
import { parseLevel } from '../js/engine.js';
import { solve, verifyDirs } from '../js/solver.js';
import { validateLevels } from '../js/validate.js';

// Before solving anything, the file has to hold together: a pack whose rooms were
// cut off would otherwise pass here by checking only the levels that parsed.
const shape = validateLevels(LEVELS, COLLECTIONS);
if (!shape.ok) {
  console.log('the level file does not hold together:');
  for (const p of shape.problems) console.log('  ' + p);
  process.exit(1);
}

const args = process.argv.slice(2);
const sampleArg = args.indexOf('--sample');
const sample = sampleArg >= 0 ? Number(args[sampleArg + 1]) || 40 : 0;
const budget = Number((args.find((a) => a.startsWith('--nodes=')) || '--nodes=200000').split('=')[1]);

const indices = [];
if (sample) {
  const step = Math.max(1, Math.floor(LEVELS.length / sample));
  for (let i = 0; i < LEVELS.length; i += step) indices.push(i);
} else {
  for (let i = 0; i < LEVELS.length; i++) indices.push(i);
}

let ok = 0;
const failures = [];
const t0 = Date.now();
for (const i of indices) {
  const lv = parseLevel(LEVELS[i].rows);
  const sol = solve(lv, { player: lv.player, boxes: lv.boxes }, { maxNodes: budget });
  if (!sol) {
    failures.push({ level: i + 1, reason: 'no solution within budget' });
    continue;
  }
  const check = verifyDirs(lv, { player: lv.player, boxes: lv.boxes }, sol.dirs);
  if (!check.ok) {
    failures.push({ level: i + 1, reason: 'solution did not solve' });
    continue;
  }
  if (sol.pushes !== LEVELS[i].par) {
    failures.push({ level: i + 1, reason: `par stored ${LEVELS[i].par}, solver says ${sol.pushes}` });
    continue;
  }
  ok++;
}

const secs = ((Date.now() - t0) / 1000).toFixed(1);
console.log(`checked ${indices.length} of ${LEVELS.length} levels in ${secs}s`);
console.log(`collections: ${COLLECTIONS.filter((c) => c.count > 0).map((c) => `${c.id} ${c.count}`).join(', ')}`);
console.log(`ok: ${ok}, failures: ${failures.length}`);
for (const f of failures.slice(0, 20)) console.log(`  level ${f.level}: ${f.reason}`);
process.exit(failures.length ? 1 : 0);
