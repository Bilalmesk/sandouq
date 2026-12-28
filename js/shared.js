// shared.js — the shared board, with no accounts.
//
// A static page has no database, so the board lives in a free public JSON store
// (jsonstorage.com): one small document per group of levels, plus one index
// document that says which group is where. Nothing here asks for a name, a
// password or a token; a player is a random id this browser made on its first
// visit, and that id is what goes on the board.
//
// The document for a level holds the fastest few entries, so the whole board for
// one level is a single fetch. Writes are read-merge-write on one document: two
// players solving the same level at the same second can lose one of the two
// entries, which is the price of having no server.
//
// The store's free documents expire if they are not written to for 30 days. The
// index carries the time it was last touched and is touched weekly by whoever
// opens the page, and a document that has expired is re-created by the next
// player to write to it, seeded from the snapshot committed in the repo.
import { LEVELS } from './levels.js';
import { parseLevel, replay } from './engine.js';
import { BOARD_INDEX, BOARD_LEVELS_PER_DOC } from './boards.js';

const BASE = 'https://jsonstorage.com';
const MAX_PER_LEVEL = 6;
const INDEX_TOUCH_MS = 7 * 24 * 3600 * 1000;

const shardOf = (levelIndex) => Math.floor(levelIndex / BOARD_LEVELS_PER_DOC);

export { shardOf };

export function docCount() {
  return Math.ceil(LEVELS.length / BOARD_LEVELS_PER_DOC);
}

async function getDoc(id) {
  const res = await fetch(`${BASE}/${id}`, { headers: { Accept: 'application/json' } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('store-read-' + res.status);
  return res.json();
}

async function putDoc(id, key, value) {
  const res = await fetch(`${BASE}/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'X-Bin-Key': key },
    body: JSON.stringify(value),
  });
  if (!res.ok) throw new Error('store-write-' + res.status);
  return res.json().catch(() => ({}));
}

async function createDoc(value) {
  const res = await fetch(BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  });
  if (!res.ok) throw new Error('store-create-' + res.status);
  const doc = await res.json();
  return { id: doc.id, key: doc.key };
}

// ---------------------------------------------------------------- entries
// An entry travels as an array, not an object: the move list is the bulk of it
// and the keys would double the document for no gain.
// [playerId, name, timeMs, pushes, moves, ts, moveString]
export function packEntry(e) {
  return [e.playerId, e.name, Math.round(e.timeMs), e.pushes, e.moves, e.ts, e.movesString];
}

export function unpackEntry(row, levelIndex) {
  if (!Array.isArray(row) || row.length < 7) return null;
  const [playerId, name, timeMs, pushes, moves, ts, movesString] = row;
  if (typeof playerId !== 'string' || !playerId) return null;
  if (typeof movesString !== 'string' || !/^[URDL]+$/.test(movesString) || movesString.length > 4000) return null;
  return {
    level: levelIndex + 1,
    playerId,
    login: String(name || playerId).slice(0, 24),
    timeMs: Math.max(0, Math.min(24 * 3600 * 1000, Number(timeMs) || 0)),
    pushes: Math.max(0, Number(pushes) || 0),
    movesCount: Math.max(0, Number(moves) || 0),
    ts: Number(ts) || 0,
    moves: movesString,
  };
}

/**
 * Add one entry to a level's list. One row per player, best time wins, and the
 * list is capped so a document cannot grow without bound.
 */
export function mergeEntry(rows, entry) {
  const list = Array.isArray(rows) ? rows.slice() : [];
  const idx = list.findIndex((r) => Array.isArray(r) && r[0] === entry[0]);
  if (idx >= 0) {
    if (Number(entry[2]) >= Number(list[idx][2])) return { rows: list, changed: false };
    list[idx] = entry;
  } else {
    list.push(entry);
  }
  list.sort((a, b) => Number(a[2]) - Number(b[2]) || Number(a[5]) - Number(b[5]));
  const capped = list.slice(0, MAX_PER_LEVEL);
  const changed = idx >= 0 || capped.some((r) => r[0] === entry[0]);
  return { rows: capped, changed };
}

/**
 * Replay every entry for one level and drop anything that does not finish it.
 * Moves and pushes shown are the ones the replay produced, never the ones the
 * entry claimed.
 */
export function verifyRows(rows, levelIndex) {
  const level = LEVELS[levelIndex];
  if (!level) return { valid: [], rejected: 0 };
  const parsed = parseLevel(level.rows);
  const valid = [];
  let rejected = 0;
  for (const row of rows || []) {
    const entry = unpackEntry(row, levelIndex);
    if (!entry) {
      rejected++;
      continue;
    }
    const result = replay(parsed, entry.moves);
    if (!result.solved) {
      rejected++;
      continue;
    }
    valid.push({ ...entry, movesCount: result.moves, pushes: result.pushes });
  }
  return { valid, rejected };
}


/** Rank one level's entries for the board. */
export function rankBoard(entries, levelIndex, playerId, sort = 'time') {
  const all = (entries || []).filter((e) => e.level === levelIndex + 1);
  const ranked = all.slice().sort((a, b) => {
    if (sort === 'moves') return a.movesCount - b.movesCount || a.timeMs - b.timeMs;
    if (sort === 'pushes') return a.pushes - b.pushes || a.timeMs - b.timeMs;
    return a.timeMs - b.timeMs || a.ts - b.ts;
  });
  const first = all.slice().sort((a, b) => a.ts - b.ts)[0] || null;
  const mine = playerId ? all.find((e) => e.playerId === playerId) || null : null;
  const rank = mine ? ranked.findIndex((e) => e.playerId === playerId) + 1 : 0;
  return {
    ranked,
    fastest: ranked.slice(0, 10),
    first,
    mine,
    rank,
    total: ranked.length,
    percentile: rank > 0 && ranked.length >= 8 ? Math.round(((ranked.length - rank) / (ranked.length - 1)) * 100) : null,
  };
}

// ---------------------------------------------------------------- documents
let indexCache = null;

export async function readIndex() {
  if (indexCache) return indexCache;
  const doc = await getDoc(BOARD_INDEX.bin);
  if (doc && Array.isArray(doc.docs)) {
    indexCache = doc;
    return doc;
  }
  // Expired or missing: rebuild it from what the repo shipped with.
  indexCache = { v: 1, docs: BOARD_INDEX.docs, touched: 0, rebuilt: true };
  return indexCache;
}

/** Keep the index alive: written at most once a week, by whoever opens it. */
export async function touchIndex() {
  const doc = await readIndex();
  if (doc.rebuilt || Date.now() - (Number(doc.touched) || 0) < INDEX_TOUCH_MS) return doc;
  doc.touched = Date.now();
  try {
    await putDoc(BOARD_INDEX.bin, BOARD_INDEX.key, doc);
  } catch {
    /* the board still works; it will try again next visit */
  }
  return doc;
}

async function docFor(shard) {
  const index = await readIndex();
  let slot = index.docs[shard];
  if (!slot) return null;
  let doc = await getDoc(slot.id);
  if (!doc) {
    // The free store drops documents nobody writes to for 30 days. Make a new
    // one, put it in the index, and carry on from whatever the repo's snapshot
    // still remembers for these levels.
    const seed = await readSnapshot();
    const levels = {};
    for (let i = shard * BOARD_LEVELS_PER_DOC; i < Math.min(LEVELS.length, (shard + 1) * BOARD_LEVELS_PER_DOC); i++) {
      if (seed && seed.levels && seed.levels[i]) levels[i] = seed.levels[i];
    }
    const made = await createDoc({ v: 1, levels });
    index.docs[shard] = made;
    index.touched = Date.now();
    indexCache = index;
    await putDoc(BOARD_INDEX.bin, BOARD_INDEX.key, index).catch(() => {});
    doc = { v: 1, levels };
  }
  return { doc, slot: index.docs[shard] };
}

async function readSnapshot() {
  try {
    const res = await fetch('scores/snapshot.json', { cache: 'no-cache' });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * Every verified entry for one level, ready for the board.
 *
 * `ok` says whether the board could actually be read. An empty list with ok
 * false means the store was unreachable, not that nobody has played: the page
 * has to be able to tell those apart, because "no times yet" is a claim about
 * other people and a failed fetch is not.
 */
export async function boardEntries(levelIndex) {
  const shard = shardOf(levelIndex);
  let doc = null;
  try {
    const found = await docFor(shard);
    doc = found && found.doc;
  } catch {
    doc = null;
  }
  if (doc) {
    const rows = doc.levels ? doc.levels[levelIndex] : null;
    return { ...verifyRows(rows, levelIndex), ok: true, source: 'live', takenAt: 0 };
  }
  // The live board could not be read. A saved copy is not the live board: it is
  // shown as what it is, with the date it was taken, or not at all.
  const seed = await readSnapshot();
  if (seed && seed.levels && seed.levels[levelIndex] && seed.levels[levelIndex].length) {
    const rows = seed.levels[levelIndex];
    return { ...verifyRows(rows, levelIndex), ok: false, source: 'snapshot', takenAt: Number(seed.takenAt) || 0 };
  }
  // A saved copy with nothing for this level is not worth showing as a copy: it
  // would read as "nobody has played" with a footnote. Say the board is down.
  return { valid: [], rejected: 0, ok: false, source: 'none', takenAt: 0 };
}

/**
 * Remove this browser's rows from one level's document. Used by the checks, so
 * that running them never leaves a "PanelCheck" on the board a player sees.
 */
export async function removeEntries(levelIndex, playerIds) {
  const shard = shardOf(levelIndex);
  const found = await docFor(shard);
  if (!found) return 0;
  const doc = found.doc;
  doc.levels = doc.levels || {};
  const before = doc.levels[levelIndex] || [];
  const rows = before.filter((r) => !playerIds.includes(r[0]));
  if (rows.length === before.length) return 0;
  if (rows.length) doc.levels[levelIndex] = rows;
  else delete doc.levels[levelIndex];
  await putDoc(found.slot.id, found.slot.key, doc);
  return before.length - rows.length;
}

/** Put this player's solve on the board. Returns what the board now holds. */
export async function publishEntry({ playerId, name, levelIndex, timeMs, pushes, moves, movesString, ts }) {
  const shard = shardOf(levelIndex);
  const found = await docFor(shard);
  if (!found) throw new Error('store-no-doc');
  const doc = found.doc;
  doc.levels = doc.levels || {};
  const entry = packEntry({ playerId, name, timeMs, pushes, moves, movesString, ts });
  const { rows, changed } = mergeEntry(doc.levels[levelIndex], entry);
  doc.levels[levelIndex] = rows;
  if (changed) await putDoc(found.slot.id, found.slot.key, doc);
  return { changed, rows };
}
