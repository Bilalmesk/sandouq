// tools/import-boxoban.js — add a hard pack from the Boxoban dataset.
//
// Boxoban (github.com/google-deepmind/boxoban-levels) is Apache 2.0 and is the
// only hard Sokoban set I could find whose licence actually permits shipping it.
// It is generated, not hand-made: the famous hand-made collections (Thinking
// Rabbit's original, Yoshio Murase's) are copyrighted and are not used.
//
// A found level is not our level, so every one of them goes through the same
// gate a generated room does: our own solver proves it and its push-optimal
// count becomes par (never theirs), and it has to need a detour - a box moved
// away from a goal before it can come back - which is the measure that separates
// hard from long. Levels that fail either are dropped, however famous the set.
//
//   node tools/import-boxoban.js                 # measure, print, write nothing
//   node tools/import-boxoban.js --write         # append the pack to js/levels.js
//   node tools/import-boxoban.js --count 60 --par 12-24 --id knots
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { parseLevel } from '../js/engine.js';
import { solve } from '../js/solver.js';
import { LEVELS, COLLECTIONS } from '../js/levels.js';

const ROOT = new URL('..', import.meta.url).pathname;
const CACHE = ROOT + 'tools/.cache/boxoban/';
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=')[1] : fallback;
};
const count = Number(flag('count', 60));
const [parLo, parHi] = flag('par', '12-24').split('-').map(Number);
const id = flag('id', 'knots');
const nameEn = flag('name', 'Knots');
const write = args.includes('--write');

mkdirSync(CACHE, { recursive: true });

// The dataset ships as four files of a thousand levels each.
async function files() {
  const out = [];
  for (let i = 0; i < 4; i++) {
    const name = `00${i}.txt`;
    const path = CACHE + name;
    if (!existsSync(path)) {
      const url = `https://raw.githubusercontent.com/google-deepmind/boxoban-levels/master/hard/${name}`;
      console.log(`  fetching ${name}`);
      const res = await fetch(url);
      if (!res.ok) throw new Error(`fetch ${name}: ${res.status}`);
      writeFileSync(path, await res.text());
    }
    out.push(path);
  }
  return out;
}

const canon = (rows) =>
  rows
    .map((r) => r.replace(/[@+]/g, '').replace(/\$/g, 'b').replace(/\*/g, 'B'))
    .join('/');

const existing = new Set(LEVELS.map((l) => canon(l.rows)));
const accepted = [];
let seen = 0;
let solved = 0;
let noDetour = 0;
let outOfBand = 0;
let duplicate = 0;

const started = Date.now();
for (const path of await files()) {
  const chunks = readFileSync(path, 'utf8').split(/^;\s*\d+\s*$/m).slice(1);
  for (const chunk of chunks) {
    if (accepted.length >= count) break;
    const rows = chunk
      .split('\n')
      .map((r) => r.replace(/\s+$/, ''))
      .filter((r) => r.length);
    if (!rows.length) continue;
    seen++;
    const level = parseLevel(rows);
    if (!level.boxes.length || level.boxes.length !== level.goals.reduce((a, b) => a + b, 0)) continue;
    if (level.player < 0) continue;
    const key = canon(rows);
    if (existing.has(key)) {
      duplicate++;
      continue;
    }
    const sol = solve(level, { player: level.player, boxes: level.boxes }, { maxNodes: 400000 });
    if (!sol) continue;
    solved++;
    if (sol.pushes < parLo || sol.pushes > parHi) {
      outOfBand++;
      continue;
    }
    // The measure: solvable at all if every box may only move closer to a goal.
    const monotone = solve(level, { player: level.player, boxes: level.boxes }, { maxNodes: 400000, monotone: true });
    if (monotone) {
      noDetour++;
      continue;
    }
    existing.add(key);
    accepted.push({ rows, par: sol.pushes, parMoves: sol.moves, boxes: level.boxes.length });
  }
  if (accepted.length >= count) break;
}

accepted.sort((a, b) => a.par - b.par || a.parMoves - b.parMoves);
const secs = ((Date.now() - started) / 1000).toFixed(1);
console.log(
  `read ${seen} levels in ${secs}s: ${solved} solved, ${accepted.length} accepted\n` +
    `  dropped: ${outOfBand} outside par ${parLo}-${parHi}, ${noDetour} solvable without a detour, ${duplicate} already in the game`
);
if (accepted.length) {
  const pars = accepted.map((a) => a.par);
  console.log(`  accepted par ${Math.min(...pars)}-${Math.max(...pars)}, ${accepted.length} levels`);
}

if (!write) {
  console.log('\n(dry run: nothing written)');
  process.exit(0);
}

if (!accepted.length) {
  console.log('\nnothing accepted, nothing written');
  process.exit(1);
}

// Append, never renumber: the shipped levels keep their indices, their records
// and their board entries. Only the picker order changes.
const file = ROOT + 'js/levels.js';
const src = readFileSync(file, 'utf8');
const body = accepted
  .map((l) => `  { par: ${l.par}, boxes: ${l.boxes}, rows: [${l.rows.map((r) => JSON.stringify(r)).join(', ')}] }`)
  .join(',\n');
const marker = '\n];\n';
const last = src.lastIndexOf(marker);
if (last < 0) throw new Error('levels.js: could not find the end of LEVELS');
// The last shipped entry may already end with a comma; do not make a hole.
const head = src.slice(0, last).replace(/,\s*$/, '');
let next = head + ',\n' + body + src.slice(last);

// Add the pack to COLLECTIONS unless it is already there.
if (!next.includes(`id: ${JSON.stringify(id)}`)) {
  const col = `  { id: ${JSON.stringify(id)}, count: ${accepted.length}, ordered: 'difficulty', name: { en: ${JSON.stringify(nameEn)} }, by: 'Levels from the Boxoban dataset (DeepMind), Apache 2.0.' },\n`;
  const colEnd = next.indexOf('];', next.indexOf('export const COLLECTIONS'));
  next = next.slice(0, colEnd) + col + next.slice(colEnd);
}
writeFileSync(file, next);
console.log(`\nappended ${accepted.length} levels as "${id}" to js/levels.js`);
