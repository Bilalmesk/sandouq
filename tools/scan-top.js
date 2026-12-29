// tools/scan-top.js — how many rooms above par 30 exist in the Boxoban hard set,
// and how many of them pass the bar the rest of the game meets: our solver proves
// them, our par is theirs, and they need a detour.
//
//   node tools/scan-top.js [--min=32] [--max=44]
import { readFileSync, existsSync } from 'node:fs';
import { parseLevel } from '../js/engine.js';
import { solve } from '../js/solver.js';
import { LEVELS } from '../js/levels.js';

const ROOT = new URL('..', import.meta.url).pathname;
const CACHE = ROOT + 'tools/.cache/boxoban/';
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=')[1] : fallback;
};
const min = Number(flag('min', 32));
const max = Number(flag('max', 44));

const canon = (rows) => rows.map((r) => r.replace(/[@+]/g, '').replace(/\$/g, 'b').replace(/\*/g, 'B')).join('/');
const existing = new Set(LEVELS.map((l) => canon(l.rows)));

let seen = 0;
let solved = 0;
let inBand = 0;
let noDetour = 0;
let dup = 0;
const kept = [];
const t0 = Date.now();

for (let f = 0; f < 4; f++) {
  const path = `${CACHE}00${f}.txt`;
  if (!existsSync(path)) {
    console.log(`missing ${path} - run tools/import-boxoban.js once to fetch the set`);
    continue;
  }
  for (const chunk of readFileSync(path, 'utf8').split(/^;\s*\d+\s*$/m).slice(1)) {
    const rows = chunk.split('\n').map((r) => r.replace(/\s+$/, '')).filter((r) => r.length);
    if (!rows.length) continue;
    const level = parseLevel(rows);
    if (!level.boxes.length || level.boxes.length !== level.goals.reduce((a, b) => a + b, 0)) continue;
    seen++;
    const key = canon(rows);
    if (existing.has(key)) {
      dup++;
      continue;
    }
    const sol = solve(level, { player: level.player, boxes: level.boxes }, { maxNodes: 400000 });
    if (!sol) continue;
    solved++;
    if (sol.pushes < min || sol.pushes > max) continue;
    inBand++;
    const mon = solve(level, { player: level.player, boxes: level.boxes }, { maxNodes: 400000, monotone: true });
    if (mon) {
      noDetour++;
      continue;
    }
    existing.add(key);
    kept.push({ par: sol.pushes, moves: sol.moves });
  }
}

const secs = ((Date.now() - t0) / 1000).toFixed(1);
const pars = kept.map((k) => k.par).sort((a, b) => a - b);
console.log(`read ${seen} rooms in ${secs}s: ${solved} solved, ${inBand} in par ${min}-${max}, ${kept.length} pass every test`);
console.log(`  dropped: ${noDetour} solvable without a detour, ${dup} already in the game`);
if (pars.length) {
  const pct = (p) => pars[Math.min(pars.length - 1, Math.floor(pars.length * p))];
  const hist = {};
  for (const p of pars) hist[p] = (hist[p] || 0) + 1;
  console.log(`  par ${pars[0]}-${pars[pars.length - 1]}, median ${pct(0.5)}`);
  console.log(`  histogram ${JSON.stringify(hist)}`);
}
