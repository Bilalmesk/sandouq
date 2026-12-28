// tools/shared-check.js — one real round trip against the shared board.
//
// The board's logic can be tested offline, but the thing that actually breaks is
// the store: a document that will not take a write, a read that comes back
// shaped differently, CORS. So this publishes a real solve to the live board,
// reads it back through the same path the page uses, checks a forged move list
// is dropped, then removes its own entry again.
import { LEVELS } from '../js/levels.js';
import { parseLevel } from '../js/engine.js';
import { solve } from '../js/solver.js';
import { publishEntry, boardEntries, mergeEntry, shardOf, docCount, unpackEntry, verifyRows } from '../js/shared.js';
import { BOARD_INDEX } from '../js/boards.js';

const DIR = 'URDL';
const pid = 'p_check000001';
const name = 'Check';
const failures = [];
const check = (ok, label, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${extra ? '  ' + extra : ''}`);
  if (!ok) failures.push(label);
};

// --- offline logic --------------------------------------------------------
check(docCount() * 25 >= LEVELS.length, 'every level has a document', `${docCount()} documents for ${LEVELS.length} levels`);
check(shardOf(0) === 0 && shardOf(24) === 0 && shardOf(25) === 1, 'levels map to the right document');
{
  const a = [pid, name, 9000, 10, 20, 1, 'URDL'];
  const b = [pid, name, 8000, 9, 18, 2, 'URDL'];
  let r = mergeEntry([], a);
  check(r.changed && r.rows.length === 1, 'a new entry is added');
  r = mergeEntry(r.rows, b);
  check(r.changed && r.rows[0][2] === 8000, 'a faster time replaces the slower one');
  r = mergeEntry(r.rows, a);
  check(!r.changed && r.rows[0][2] === 8000, 'a slower time does not replace it');
  const many = [];
  for (let i = 0; i < 12; i++) many.push([`p_${i}`, 'x', 1000 + i, 1, 1, i, 'URDL']);
  const capped = mergeEntry([], [pid, name, 5000, 1, 1, 9, 'URDL']);
  let rows = capped.rows;
  for (const row of many) rows = mergeEntry(rows, row).rows;
  check(rows.length <= 6, 'the list is capped', `${rows.length} rows`);
  check(rows[0][2] === 1000, 'the cap keeps the fastest', `${rows[0][2]}ms`);
}

// --- a real level ---------------------------------------------------------
const idx = 0;
const level = parseLevel(LEVELS[idx].rows);
const sol = solve(level, { player: level.player, boxes: level.boxes }, { maxNodes: 200000 });
check(Boolean(sol), 'level 1 solves', sol ? `${sol.pushes} pushes` : 'no solution');
const movesString = sol ? sol.dirs.map((d) => DIR[d]).join('') : '';

try {
  const before = await boardEntries(idx);
  check(Array.isArray(before.valid), 'the live board answers', `${before.valid.length} entries on level 1`);

  const published = await publishEntry({
    playerId: pid,
    name,
    levelIndex: idx,
    timeMs: 4321,
    pushes: sol ? sol.pushes : 0,
    moves: sol ? sol.dirs.length : 0,
    movesString,
    ts: Date.now(),
  });
  check(published.changed, 'a solve is written to the live board');

  const after = await boardEntries(idx);
  const mine = after.valid.find((e) => e.playerId === pid);
  check(Boolean(mine), 'it reads back through the same path the page uses');
  check(mine && mine.pushes === sol.pushes, 'the pushes are the replay’s, not the entry’s', mine ? `${mine.pushes}p` : 'none');
  check(mine && mine.movesCount === sol.dirs.length, 'the move count is the replay’s', mine ? `${mine.movesCount}m` : 'none');

  // a forged entry: right shape, moves that do not solve
  const forged = await publishEntry({
    playerId: 'p_forged00001',
    name: 'Forged',
    levelIndex: idx,
    timeMs: 1,
    pushes: 1,
    moves: 1,
    movesString: 'URDLURDLURDL',
    ts: Date.now(),
  });
  const withForged = await boardEntries(idx);
  check(!withForged.valid.some((e) => e.playerId === 'p_forged00001'), 'a forged move list is dropped by the replay');
  check(withForged.rejected >= 1, 'and counted as rejected', `${withForged.rejected} rejected`);
  check(forged.changed, 'the forged entry was still written (the board filters on read)');

  // clean up both, so the live board is left as it was found
  const { BOARD_INDEX: IDX } = await import('../js/boards.js');
  const slot = IDX.docs[shardOf(idx)];
  const doc = await (await fetch(`https://jsonstorage.com/${slot.id}`)).json();
  const rows = (doc.levels[idx] || []).filter((r) => r[0] !== pid && r[0] !== 'p_forged00001');
  if (rows.length) doc.levels[idx] = rows;
  else delete doc.levels[idx];
  const res = await fetch(`https://jsonstorage.com/${slot.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'X-Bin-Key': slot.key },
    body: JSON.stringify(doc),
  });
  check(res.ok, 'the test entries are removed again', `http ${res.status}`);
} catch (err) {
  check(false, 'the live round trip ran', String(err.message || err));
}

console.log(`\n${failures.length ? 'FAILURES: ' + failures.join('; ') : 'all good'}`);
process.exit(failures.length ? 1 : 0);
