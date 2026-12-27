// engine.js — pure box-pushing puzzle logic. No DOM, no browser APIs.
// Loads in the browser as an ES module and in Node for tests and level generation.

export const DX = [0, 1, 0, -1];
export const DY = [-1, 0, 1, 0];
export const DIR_CHARS = ['U', 'R', 'D', 'L'];

const WALL = '#';
const GOAL_CHARS = '.+*';
const BOX_CHARS = '$*';
const PLAYER_CHARS = '@+';

/**
 * Parse level rows (standard Sokoban characters) into a compact level object.
 * # wall   space floor   . goal   $ box   * box on goal   @ player   + player on goal
 */
export function parseLevel(rows) {
  const h = rows.length;
  let w = 0;
  for (const row of rows) if (row.length > w) w = row.length;
  const walls = new Uint8Array(w * h);
  const goals = new Uint8Array(w * h);
  const boxes = [];
  let player = -1;
  for (let y = 0; y < h; y++) {
    const row = rows[y];
    for (let x = 0; x < w; x++) {
      const ch = x < row.length ? row[x] : ' ';
      const i = y * w + x;
      if (ch === WALL) walls[i] = 1;
      if (GOAL_CHARS.includes(ch)) goals[i] = 1;
      if (BOX_CHARS.includes(ch)) boxes.push(i);
      if (PLAYER_CHARS.includes(ch)) player = i;
    }
  }
  return { w, h, walls, goals, boxes, player };
}

export function createState(level) {
  return {
    level,
    player: level.player,
    boxes: new Set(level.boxes),
    moves: 0,
    pushes: 0,
    history: [],
    lastPushDir: -1,
  };
}

export function stateFrom(level, player, boxes) {
  return {
    level,
    player,
    boxes: new Set(boxes),
    moves: 0,
    pushes: 0,
    history: [],
    lastPushDir: -1,
  };
}

export function canMove(state, dir) {
  const { level } = state;
  const w = level.w;
  const from = state.player;
  const x = from % w;
  const y = (from - x) / w;
  const nx = x + DX[dir];
  const ny = y + DY[dir];
  if (nx < 0 || ny < 0 || nx >= w || ny >= level.h) return false;
  const to = ny * w + nx;
  if (level.walls[to]) return false;
  if (!state.boxes.has(to)) return true;
  const bx = nx + DX[dir];
  const by = ny + DY[dir];
  if (bx < 0 || by < 0 || bx >= w || by >= level.h) return false;
  const beyond = by * w + bx;
  return !level.walls[beyond] && !state.boxes.has(beyond);
}

/** Apply one move. Returns true when the move happened. */
export function move(state, dir) {
  if (!canMove(state, dir)) return false;
  const { level } = state;
  const w = level.w;
  const from = state.player;
  const to = from + DY[dir] * w + DX[dir];
  const entry = { dir, from, to, boxFrom: -1, boxTo: -1 };
  if (state.boxes.has(to)) {
    const beyond = to + DY[dir] * w + DX[dir];
    state.boxes.delete(to);
    state.boxes.add(beyond);
    state.pushes++;
    entry.boxFrom = to;
    entry.boxTo = beyond;
    state.lastPushDir = dir;
  }
  state.player = to;
  state.moves++;
  state.history.push(entry);
  return true;
}

export function undo(state) {
  const entry = state.history.pop();
  if (!entry) return false;
  state.player = entry.from;
  if (entry.boxFrom >= 0) {
    state.boxes.delete(entry.boxTo);
    state.boxes.add(entry.boxFrom);
    state.pushes--;
  }
  state.moves--;
  return true;
}

export function isSolved(state) {
  for (const box of state.boxes) if (!state.level.goals[box]) return false;
  return true;
}

/** Play a string of moves ("URDL" characters, whitespace ignored). */
export function applyMoves(state, moves) {
  let played = 0;
  for (const ch of moves) {
    const dir = DIR_CHARS.indexOf(ch);
    if (dir < 0) continue;
    if (!move(state, dir)) return { ok: false, played };
    played++;
    if (isSolved(state)) break;
  }
  return { ok: true, played };
}

/** Replay a move list against a level and report whether it ends solved. */
export function replay(level, moves) {
  const state = createState(level);
  let pushes = 0;
  let played = 0;
  for (const ch of moves) {
    const dir = DIR_CHARS.indexOf(ch);
    if (dir < 0) continue;
    if (!move(state, dir)) return { solved: false, played, pushes, reason: 'illegal move' };
    played++;
    if (state.lastPushDir >= 0 && state.history.length && state.history[state.history.length - 1].boxFrom >= 0) pushes++;
    if (isSolved(state)) {
      return { solved: true, played, moves: state.moves, pushes: state.pushes };
    }
  }
  return { solved: false, played, pushes: state.pushes, reason: 'not solved' };
}
