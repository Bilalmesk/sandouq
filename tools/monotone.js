// tools/monotone.js - how many levels need the player to move a box AWAY from a
// goal before it can be solved. A level solvable while every box only ever gets
// closer is a level where the obvious plan works; a level that is not is one
// where the ordering has to be worked out. Length (par) says nothing about this.
import { writeFileSync, readFileSync } from 'node:fs';
import { LEVELS, COLLECTIONS } from '../js/levels.js';
import { parseLevel } from '../js/engine.js';
import { solve } from '../js/solver.js';

const packOf = [];
for (const c of COLLECTIONS) for (let i = 0; i < c.count; i++) packOf.push(c.id);

const rows = [];
const t0 = Date.now();
for (let i = 0; i < LEVELS.length; i++) {
  const level = parseLevel(LEVELS[i].rows);
  const start = { player: level.player, boxes: level.boxes };
  const mon = solve(level, start, { maxNodes: 60000, monotone: true });
  const opt = LEVELS[i].par;
  rows.push({
    level: i + 1,
    pack: packOf[i],
    par: opt,
    boxes: LEVELS[i].boxes,
    monotoneSolved: Boolean(mon),
    monotonePushes: mon ? mon.pushes : null,
    detour: Boolean(mon) ? mon.pushes - opt : null,
    needsDetour: !mon,
  });
}
writeFileSync(new URL('./.cache/monotone.json', import.meta.url).pathname, JSON.stringify(rows));

console.log(`measured ${rows.length} levels in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);
for (const c of COLLECTIONS) {
  const rs = rows.filter((r) => r.pack === c.id);
  const need = rs.filter((r) => r.needsDetour).length;
  const det = rs.filter((r) => r.detour > 0).map((r) => r.detour).sort((a, b) => a - b);
  console.log(
    `${c.id.padEnd(9)} n=${String(rs.length).padStart(3)} par ${Math.min(...rs.map((r) => r.par))}-${Math.max(...rs.map((r) => r.par))}` +
      ` | needs a detour ${String(need).padStart(3)} (${Math.round((need / rs.length) * 100)}%)` +
      (det.length ? ` | median extra pushes when monotone works ${det[Math.floor(det.length / 2)]}` : '')
  );
}
const need = rows.filter((r) => r.needsDetour);
console.log(`\ntotal needing a detour: ${need.length} of ${rows.length}`);
console.log('examples (shortest first):');
for (const r of need.sort((a, b) => a.par - b.par).slice(0, 10)) {
  console.log(`  level ${r.level} (${r.pack}) par ${r.par} boxes ${r.boxes}`);
}
