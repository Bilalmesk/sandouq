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

/** Walking distance from every goal cell to every floor cell, walls only.
    A box travels one cell per push, so this is a lower bound on the pushes
    still needed to bring a box from a cell to a goal. */
function goalDistanceTable(level) {
  const { w, h, walls, goals } = level;
  const n = w * h;
  const table = [];
  for (let i = 0; i < n; i++) {
    if (!goals[i]) continue;
    const d = new Int32Array(n).fill(-1);
    const q = [i];
    d[i] = 0;
    for (let qi = 0; qi < q.length; qi++) {
      const c = q[qi];
      const cx = c % w;
      const cy = (c - cx) / w;
      for (let k = 0; k < 4; k++) {
        const nx = cx + DX[k];
        const ny = cy + DY[k];
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const nc = ny * w + nx;
        if (walls[nc] || d[nc] !== -1) continue;
        d[nc] = d[c] + 1;
        q.push(nc);
      }
    }
    table.push(d);
  }
  return table;
}

/** Cheapest assignment of boxes to goals on those distances, ignoring the other
    boxes. Still a lower bound on the pushes left, and a strong one: it is what
    turns an exponential breadth-first search into a search that proves long
    solutions in a fraction of the states. */
function assignBound(boxes, table) {
  const k = boxes.length;
  if (k !== table.length) return 0;
  if (k > 12) return 0;
  const size = 1 << k;
  const INF = 0x3fffffff;
  const dp = new Int32Array(size).fill(INF);
  dp[0] = 0;
  for (let mask = 0; mask < size; mask++) {
    const base = dp[mask];
    if (base >= INF) continue;
    let i = 0;
    for (let m = mask; m; m &= m - 1) i++;
    if (i >= k) continue;
    const cell = boxes[i];
    for (let j = 0; j < k; j++) {
      if (mask & (1 << j)) continue;
      const d = table[j][cell];
      if (d < 0) continue;
      const nm = mask | (1 << j);
      if (base + d < dp[nm]) dp[nm] = base + d;
    }
  }
  return dp[size - 1] >= INF ? INF : dp[size - 1];
}

/** Distance from every cell to the nearest goal, walls only. */
function nearestGoalDistance(level, table) {
  const n = level.w * level.h;
  const out = new Int32Array(n).fill(-1);
  for (let c = 0; c < n; c++) {
    let best = -1;
    for (const d of table) {
      const v = d[c];
      if (v >= 0 && (best < 0 || v < best)) best = v;
    }
    out[c] = best < 0 ? 1e9 : best;
  }
  return out;
}

/** Binary heap on f = pushes so far + lower bound. */
class OpenHeap {
  constructor() {
    this.nodes = [];
  }
  get size() {
    return this.nodes.length;
  }
  less(a, b) {
    return a.f < b.f || (a.f === b.f && a.h < b.h);
  }
  push(node) {
    const a = this.nodes;
    a.push(node);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(a[i], a[p])) break;
      [a[i], a[p]] = [a[p], a[i]];
      i = p;
    }
  }
  pop() {
    const a = this.nodes;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && this.less(a[l], a[m])) m = l;
        if (r < a.length && this.less(a[r], a[m])) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]];
        i = m;
      }
    }
    return top;
  }
}

/**
 * Find a push-optimal solution.
 *
 * A* over pushes, with a matching lower bound (see assignBound) as the
 * heuristic. The bound is admissible and consistent, so the first goal state
 * taken off the open list is push-optimal: the push count it returns is the
 * true minimum, not a good guess. The bound is what makes long solutions
 * provable; plain breadth-first needs millions of states for a 25-push level.
 *
 * @returns {{pushes:number, moves:number, dirs:number[], chain:Array}|null}
 */
export function solve(level, start, opts = {}) {
  const { w, h, walls, goals } = level;
  const dead = opts.dead || computeDead(level);
  const maxNodes = opts.maxNodes || 250000;
  const table = goalDistanceTable(level);
  // Opt-in restriction used by the difficulty tooling: refuse any push that
  // moves a box further from its nearest goal. A level that cannot be solved
  // this way needs the player to move a box away first - the ordering problem
  // that makes a room hard rather than long. Off by default.
  const nearest = opts.monotone ? nearestGoalDistance(level, table) : null;

  const stamp = new Int32Array(w * h);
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
  const rootH = assignBound(rootBoxes, table);
  if (rootH >= 0x3fffffff) return null;
  const root = { boxes: rootBoxes, rep: rootRegion.rep, parent: null, dir: -1, boxFrom: -1, depth: 0, h: rootH, f: rootH };
  const seen = new Map([[keyOf(rootBoxes, root.rep), 0]]);
  const open = new OpenHeap();
  open.push(root);
  let nodes = 0;

  while (open.size) {
    const node = open.pop();
    if (++nodes > maxNodes) return null;
    if (allOnGoals(node.boxes, goals)) return buildSolution(level, start, node);
    const boxSet = new Set(node.boxes);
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
        if (nearest && nearest[t] > nearest[b]) continue;
        const nextBoxes = withBox(node.boxes, b, t);
        if (frozen(nextBoxes, goals, walls, w, h, t)) continue;
        const nextSet = new Set(nextBoxes);
        const region2 = flood(b, nextSet);
        const key = keyOf(nextBoxes, region2.rep);
        const depth = node.depth + 1;
        const prior = seen.get(key);
        if (prior !== undefined && prior <= depth) continue;
        const hb = assignBound(nextBoxes, table);
        if (hb >= 0x3fffffff) continue;
        const child = { boxes: nextBoxes, rep: region2.rep, parent: node, dir: d, boxFrom: b, depth, h: hb, f: depth + hb };
        seen.set(key, depth);
        if (allOnGoals(nextBoxes, goals)) return buildSolution(level, start, child);
        open.push(child);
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
