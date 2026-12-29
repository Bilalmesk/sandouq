// validate.js — the level file has to prove it is complete before the game runs.
//
// levels.js is data, and data can arrive short: a pack whose last rooms were cut
// off, a count edited in one place and not the other, a row with a tab in it, a
// level object missing its par. The game would not notice. It would draw the
// levels it parsed, print the declared count on the picker, and quietly be a
// different game from the file - which is worse than not starting at all,
// because nothing says so. So the app refuses to boot on a file that does not
// hold together, and says why on the page.
//
// What this can and cannot prove: it proves shape and counts - every pack has
// the rooms its count claims, every room is a board with one player, as many
// boxes as goals, and a par that could be true.
//
// It cannot check a "solution length", because the file does not store one: a
// level is a board and a par, not a move list. So the only honest par check is
// that a par exists and could be a push count for that room, and the proof that
// a room is solvable stays with tools/verify.js, which solves and replays every
// level. Do not add a check here for a field the data does not have.

const CHARS = new Set(['#', ' ', '.', '+', '$', '*', '@']);
const BOX = new Set(['$', '*']);
const GOAL = new Set(['.', '+', '*']);
const PLAYER = new Set(['@', '+']);

const count = (rows, chars) => {
  let n = 0;
  for (const row of rows) for (const ch of row) if (chars.has(ch)) n++;
  return n;
};

export function validateLevels(levels, collections) {
  const problems = [];
  const say = (msg) => {
    if (problems.length < 12) problems.push(msg);
  };

  if (!Array.isArray(levels) || !levels.length) {
    return { ok: false, problems: ['no levels: LEVELS is not a non-empty array'], total: 0, packs: 0 };
  }
  if (!Array.isArray(collections) || !collections.length) {
    return { ok: false, problems: ['no packs: COLLECTIONS is not a non-empty array'], total: levels.length, packs: 0 };
  }

  // The packs have to account for every level, exactly once.
  const ids = new Set();
  let declared = 0;
  for (const col of collections) {
    if (!col || typeof col.id !== 'string' || !col.id) {
      say('a pack has no id');
      continue;
    }
    if (ids.has(col.id)) say(`pack "${col.id}" is declared twice`);
    ids.add(col.id);
    if (!Number.isInteger(col.count) || col.count < 1) {
      say(`pack "${col.id}" has a count that is not a positive whole number: ${JSON.stringify(col.count)}`);
      continue;
    }
    declared += col.count;
  }
  if (declared !== levels.length) {
    say(`${collections.length} packs declare ${declared} levels but ${levels.length} parsed - the file is short or a count is wrong`);
  }

  levels.forEach((level, i) => {
    const at = `level ${i + 1}`;
    if (!level || typeof level !== 'object') return say(`${at} is not an object`);
    const rows = level.rows;
    if (!Array.isArray(rows) || rows.length < 3) return say(`${at} has no board`);
    const bad = new Set();
    for (const row of rows) {
      if (typeof row !== 'string') return say(`${at} has a row that is not text`);
      for (const ch of row) if (!CHARS.has(ch)) bad.add(ch);
    }
    if (bad.size) return say(`${at} has characters that are not part of a board: ${JSON.stringify([...bad].join(''))}`);
    const players = count(rows, PLAYER);
    if (players !== 1) return say(`${at} has ${players} players, not 1`);
    const boxes = count(rows, BOX);
    const goals = count(rows, GOAL);
    if (!boxes) return say(`${at} has no boxes`);
    if (boxes !== goals) return say(`${at} has ${boxes} boxes and ${goals} goals`);
    if (!Number.isInteger(level.par) || level.par < boxes) {
      return say(`${at} has par ${JSON.stringify(level.par)}, which cannot be a push count for ${boxes} boxes`);
    }
    if (level.boxes !== undefined && level.boxes !== boxes) {
      say(`${at} says ${JSON.stringify(level.boxes)} boxes but the board has ${boxes}`);
    }
  });

  const total = levels.length;
  return { ok: problems.length === 0, problems, total, packs: collections.length };
}
