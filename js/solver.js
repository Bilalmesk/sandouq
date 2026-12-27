// solver.js — push-optimal Sokoban solver with static dead-square pruning and
// a 2x2 freeze check. Used to verify every shipped level at build time and, in
// the browser, to answer "hint" requests from the current position.
import { DX, DY } from './engine.js';

/**
 * Cells a box can never be pushed from into any goal, ignoring other boxes.
 * Computed by walking pulls backwards out of the goals.
 */
export function computeDead(level) {
  const { w, h, walls, goals } = level;
  const n = w * h;
  const live = new Uint8Array(n);
  const stack = [];
  for (let i = 0; i < n; i++) {
    if (goals[i]) {
      live[i] = 1;
      stack.push(i);
    }
  }
  while (stack.length) {
    const c = stack.pop();
    const cx = c % w;
    const cy = (c - cx) / w;
    for (let d = 0; d < 4; d++) {
      const px = cx - DX[d];
      const py = cy - DY[d];
      if (px < 0 || py < 0 || px >= w || py >= h) continue;
      const p = py * w + px;
      if (walls[p] || live[p]) continue;
      const sx = cx - 2 * DX[d];
      const sy = cy - 2 * DY[d];
      if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
      if (walls[sy * w + sx]) continue;
      live[p] = 1;
      stack.push(p);
    }
  }
  const dead = new Uint8Array(n);
  for (let i = 0; i < n; i++) dead[i] = walls[i] || !live[i] ? 1 : 0;
  return dead;
}

function sortedBoxes(boxes) {
  return Int32Array.from([...boxes].sort((a, b) => a - b));
}

function withBox(boxes, from, to) {
  const out = new Int32Array(boxes.length);
  for (let i = 0; i < boxes.length; i++) out[i] = boxes[i] === from ? to : boxes[i];
  out.sort();
  return out;
}

function keyOf(boxes, rep) {
  let s = '';
  for (let i = 0; i < boxes.length; i++) s += boxes[i] + ',';
  return s + '#' + rep;
}

function allOnGoals(boxes, goals) {
  for (let i = 0; i < boxes.length; i++) if (!goals[boxes[i]]) return false;
  return true;
}

/** Four boxes filling a 2x2 square can never be separated: dead unless all on goals. */
function frozen(boxes, goals, walls, w, h, cell) {
  const isBox = (c) => {
    for (let i = 0; i < boxes.length; i++) if (boxes[i] === c) return true;
    return false;
  };
  const x = cell % w;
  const y = (cell - x) / w;
  for (let oy = -1; oy <= 0; oy++) {
    for (let ox = -1; ox <= 0; ox++) {
      let count = 0;
      let offGoal = false;
      for (let dy = 0; dy <= 1; dy++) {
        for (let dx = 0; dx <= 1; dx++) {
          const cx = x + ox + dx;
          const cy = y + oy + dy;
          if (cx < 0 || cy < 0 || cx >= w || cy >= h) continue;
          const c = cy * w + cx;
          if (!isBox(c)) continue;
          count++;
          if (!goals[c]) offGoal = true;
        }
      }
      if (count === 4 && offGoal) return true;
    }
  }
  return false;
}

/** Shortest walk of the player between two cells, avoiding walls and boxes. */
export function playerPath(level, boxSet, from, to) {
  const { w, h, walls } = level;
  if (from === to) return [];
  const prev = new Int32Array(w * h).fill(-2);
  const prevDir = new Int8Array(w * h);
  const queue = [from];
  prev[from] = -1;
  for (let qi = 0; qi < queue.length; qi++) {
    const c = queue[qi];
    if (c === to) break;
    const cx = c % w;
    const cy = (c - cx) / w;
    for (let d = 0; d < 4; d++) {
      const nx = cx + DX[d];
      const ny = cy + DY[d];
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const nc = ny * w + nx;
      if (walls[nc] || prev[nc] !== -2 || boxSet.has(nc)) continue;
      prev[nc] = c;
      prevDir[nc] = d;
      queue.push(nc);
    }
  }
  if (prev[to] === -2) return null;
  const dirs = [];
  let c = to;
  while (c !== from) {
    dirs.push(prevDir[c]);
    c = prev[c];
  }
  return dirs.reverse();
}

/**
 * Find a push-optimal solution.
 * @returns {{pushes:number, moves:number, dirs:number[], pushesSequence:Array}|null}
 */
export function solve(level, start, opts = {}) {
  const { w, h, walls, goals } = level;
  const n = w * h;
  const dead = opts.dead || computeDead(level);
  const maxNodes = opts.maxNodes || 250000;

  const stamp = new Int32Array(n);
  let gen = 0;
  function flood(from, boxSet) {
    gen++;
    const cells = [];
    let rep = from;
    const stack = [from];
    stamp[from] = gen;
    while (stack.length) {
      const c = stack.pop();
      cells.push(c);
      if (c < rep) rep = c;
      const cx = c % w;
      const cy = (c - cx) / w;
      for (let d = 0; d < 4; d++) {
        const nx = cx + DX[d];
        const ny = cy + DY[d];
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const nc = ny * w + nx;
        if (walls[nc] || stamp[nc] === gen || boxSet.has(nc)) continue;
        stamp[nc] = gen;
        stack.push(nc);
      }
    }
    return { cells, rep };
  }

  const rootBoxes = sortedBoxes(start.boxes);
  const rootSet = new Set(start.boxes);
  const rootRegion = flood(start.player, rootSet);
  if (rootRegion.cells.length === 0) return null;
  const root = { boxes: rootBoxes, rep: rootRegion.rep, parent: null, dir: -1, boxFrom: -1, depth: 0 };
  const seen = new Map([[keyOf(rootBoxes, root.rep), root]]);
  const queue = [root];
  let qi = 0;
  let nodes = 0;

  while (qi < queue.length) {
    const node = queue[qi++];
    if (++nodes > maxNodes) return null;
    const boxSet = new Set(node.boxes);
    if (allOnGoals(node.boxes, goals)) return buildSolution(level, start, node);
    const region = flood(node.rep, boxSet);
    for (let ci = 0; ci < region.cells.length; ci++) {
      const cell = region.cells[ci];
      const cx = cell % w;
      const cy = (cell - cx) / w;
      for (let d = 0; d < 4; d++) {
        const bx = cx + DX[d];
        const by = cy + DY[d];
        if (bx < 0 || by < 0 || bx >= w || by >= h) continue;
        const b = by * w + bx;
        if (walls[b] || !boxSet.has(b)) continue;
        const tx = bx + DX[d];
        const ty = by + DY[d];
        if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
        const t = ty * w + tx;
        if (walls[t] || boxSet.has(t)) continue;
        if (dead[t] && !goals[t]) continue;
        const nextBoxes = withBox(node.boxes, b, t);
        if (frozen(nextBoxes, goals, walls, w, h, t)) continue;
        const nextSet = new Set(nextBoxes);
        const region2 = flood(b, nextSet);
        const key = keyOf(nextBoxes, region2.rep);
        if (seen.has(key)) continue;
        const child = { boxes: nextBoxes, rep: region2.rep, parent: node, dir: d, boxFrom: b, depth: node.depth + 1 };
        seen.set(key, child);
        if (allOnGoals(nextBoxes, goals)) return buildSolution(level, start, child);
        queue.push(child);
      }
    }
  }
  return null;
}

function buildSolution(level, start, node) {
  const chain = [];
  let cur = node;
  while (cur && cur.parent) {
    chain.push({ dir: cur.dir, boxFrom: cur.boxFrom });
    cur = cur.parent;
  }
  chain.reverse();
  const dirs = [];
  const state = { player: start.player, boxes: new Set(start.boxes) };
  for (const step of chain) {
    const stand = step.boxFrom - (DY[step.dir] * level.w + DX[step.dir]);
    const walk = playerPath(level, state.boxes, state.player, stand);
    if (!walk) return null;
    dirs.push(...walk);
    dirs.push(step.dir);
    state.boxes.delete(step.boxFrom);
    state.boxes.add(step.boxFrom + DY[step.dir] * level.w + DX[step.dir]);
    state.player = step.boxFrom;
  }
  return { pushes: chain.length, moves: dirs.length, dirs, chain };
}

/** Replay dirs to check a solution really solves the level. */
export function verifyDirs(level, start, dirs) {
  const { DX: dx, DY: dy } = { DX, DY };
  let player = start.player;
  const boxes = new Set(start.boxes);
  let pushes = 0;
  for (const d of dirs) {
    const from = player;
    const x = from % level.w;
    const y = (from - x) / level.w;
    const nx = x + dx[d];
    const ny = y + dy[d];
    const to = ny * level.w + nx;
    if (level.walls[to]) return { ok: false, pushes };
    if (boxes.has(to)) {
      const beyond = to + dy[d] * level.w + dx[d];
      if (level.walls[beyond] || boxes.has(beyond)) return { ok: false, pushes };
      boxes.delete(to);
      boxes.add(beyond);
      pushes++;
    }
    player = to;
  }
  for (const b of boxes) if (!level.goals[b]) return { ok: false, pushes };
  return { ok: true, pushes };
}
