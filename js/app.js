// app.js — the whole game: board rendering, input, progress, levels, scores.
import { COLLECTIONS, LEVELS } from './levels.js';
import { parseLevel, createState, move, undo, isSolved, DIR_CHARS } from './engine.js';
import { solve } from './solver.js';
import { validateLevels } from './validate.js';
import { refuse } from './fatal.js';
import { t } from './i18n.js';
import * as lb from './leaderboard.js';
import * as shared from './shared.js';

// The level file is data, and data can arrive short: a pack cut off at the end, a
// count edited in one place and not the other, a row with a tab in it. So nothing
// below runs until the file has proved that every pack holds the rooms its count
// claims. A file that does not hold together stops the page and says why, rather
// than starting a shorter game than the file declares.
const dataCheck = validateLevels(LEVELS, COLLECTIONS);
if (!dataCheck.ok) refuse(dataCheck.problems);

const STORE_KEY = 'sandouq.v1';
const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];

const $ = (id) => document.getElementById(id);
const boardEl = $('board');
const boardWrap = $('board-wrap');
const sheet = $('sheet');
const sheetBody = $('sheet-body');
const sheetTitle = $('sheet-title');

// A previous version of this page kept a GitHub token in this browser. Nothing
// reads it any more and nothing should: drop it, so no visitor is left holding a
// credential for a page that cannot use one.
try {
  localStorage.removeItem('sandouq.token');
} catch {
  /* storage blocked: nothing to clean */
}
let store = loadStore();
let lang = store.lang || ((navigator.language || 'en').toLowerCase().startsWith('ar') ? 'ar' : 'en');
let theme = store.theme || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
function firstIndexOf(collectionId) {
  let acc = 0;
  for (const col of COLLECTIONS) {
    if (col.id === collectionId) return acc;
    acc += col.count;
  }
  return 0;
}
let levelIndex = clampLevel(store.lastLevel === undefined ? firstIndexOf('start') : store.lastLevel);
let level = parseLevel(LEVELS[levelIndex].rows);
let state = createState(level);
let moveList = [];
let tiles = [];
let boxEls = [];
let boxCells = [];
let playerEl = null;
let boardCell = 0;
let boardPad = 10;
let viewBox = { x0: 0, y0: 0, w: 1, h: 1 };
const vx = (x) => x - viewBox.x0;
const vy = (y) => y - viewBox.y0;
let running = false;
let startAt = 0;
let elapsed = 0;
let timerId = 0;
let solvedThisRun = false;
let loaded = false;
let replaying = false;
let sheetView = null;
let scoreState = { status: 'idle', entries: [], error: '', sort: 'time', rejected: 0 };

// ---------------------------------------------------------------- storage
function loadStore() {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) || '{}') || {};
  } catch {
    return {};
  }
}
function saveStore() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  } catch {
    /* private mode: play still works */
  }
}
function clampLevel(i) {
  return Math.max(0, Math.min(LEVELS.length - 1, Number(i) || 0));
}

// ---------------------------------------------------------------- i18n
function applyI18n() {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(lang, el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-title]')) el.title = t(lang, el.dataset.i18nTitle);
  $('foot-count').textContent = t(lang, 'solvedCount', {
    done: Object.keys(store.best || {}).length,
    total: LEVELS.length,
  });
  updateHud();
  if (sheetView) renderSheet();
}
function applyTheme() {
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#14161a' : '#f2ece1');
}

// ---------------------------------------------------------------- board
function insideCells(lv) {
  const { w, h, walls } = lv;
  const inside = new Uint8Array(w * h);
  const stack = [lv.player];
  inside[lv.player] = 1;
  while (stack.length) {
    const c = stack.pop();
    const x = c % w;
    const y = (c - x) / w;
    for (let d = 0; d < 4; d++) {
      const nx = x + DX[d];
      const ny = y + DY[d];
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const nc = ny * w + nx;
      if (walls[nc] || inside[nc]) continue;
      inside[nc] = 1;
      stack.push(nc);
    }
  }
  return inside;
}

function buildBoard() {
  boardEl.textContent = '';
  // The old player element went with the board contents; drop the stale
  // reference so resetPieces builds a fresh one. Without this the player was
  // drawn once and then silently missing on every level loaded afterwards.
  playerEl = null;
  tiles = [];
  const lv = level;
  const inside = insideCells(lv);
  const frag = document.createDocumentFragment();
  const nearInside = (x, y) => {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= lv.w || ny >= lv.h) continue;
        if (inside[ny * lv.w + nx]) return true;
      }
    }
    return false;
  };
  for (let y = 0; y < lv.h; y++) {
    for (let x = 0; x < lv.w; x++) {
      const i = y * lv.w + x;
      let cls = '';
      if (inside[i]) cls = 'cell floor' + ((x + y) & 1 ? ' alt' : '') + (lv.goals[i] ? ' goal' : '');
      else if (lv.walls[i] && nearInside(x, y)) cls = 'cell wall';
      if (!cls) continue;
      const el = document.createElement('div');
      el.className = cls;
      el.dataset.x = x;
      el.dataset.y = y;
      tiles.push(el);
      frag.appendChild(el);
    }
  }
  // Size the board to what is actually drawn: ragged levels (several Microban
  // ones are) would otherwise carry empty columns and shrink the cells for
  // nothing.
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -1;
  let y1 = -1;
  for (const el of tiles) {
    const x = +el.dataset.x;
    const y = +el.dataset.y;
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  viewBox = x1 < 0 ? { x0: 0, y0: 0, w: 1, h: 1 } : { x0, y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  boardEl.appendChild(frag);
  buildPreviewPool();
  resetPieces();
}

function resetPieces() {
  for (const el of boxEls) el.remove();
  boxCells = [...state.boxes];
  boxEls = boxCells.map(() => {
    const el = document.createElement('div');
    el.className = 'piece box';
    boardEl.appendChild(el);
    return el;
  });
  if (!playerEl) {
    playerEl = document.createElement('div');
    playerEl.className = 'piece player';
    boardEl.appendChild(playerEl);
  }
  // Place the pieces without animating them in: the transition is for moves,
  // and on a fresh load it made every piece slide from the corner into place.
  boardEl.classList.add('snap');
  layout();
  requestAnimationFrame(() => requestAnimationFrame(() => boardEl.classList.remove('snap')));
}

function geometry() {
  return { cell: boardCell, pad: boardPad };
}

// Push preview: for every direction where a press would actually move a box,
// the box that would move gets a thin outline and its landing cell a faint
// tint. Rebuilt only when the board changes, never on a timer, and always on so
// it reads the same on a phone where there is no hover.
let pvBoxEls = [];
let pvDestEls = [];

function buildPreviewPool() {
  pvBoxEls = [];
  pvDestEls = [];
  for (let i = 0; i < 4; i++) {
    const box = document.createElement('div');
    box.className = 'pv-box';
    box.hidden = true;
    boardEl.appendChild(box);
    pvBoxEls.push(box);
    const dest = document.createElement('div');
    dest.className = 'pv-dest';
    dest.hidden = true;
    boardEl.appendChild(dest);
    pvDestEls.push(dest);
  }
}

function updatePreview() {
  if (!pvBoxEls.length) return;
  let slot = 0;
  const { cell, pad } = geometry();
  const w = level.w;
  const px = state.player % w;
  const py = (state.player - px) / w;
  const live = !solvedThisRun && cell > 0;
  for (let d = 0; d < 4 && live; d++) {
    const bx = px + DX[d];
    const by = py + DY[d];
    if (bx < 0 || by < 0 || bx >= w || by >= level.h) continue;
    const b = by * w + bx;
    if (!state.boxes.has(b)) continue;
    const tx = bx + DX[d];
    const ty = by + DY[d];
    if (tx < 0 || ty < 0 || tx >= w || ty >= level.h) continue;
    const t = ty * w + tx;
    if (level.walls[t] || state.boxes.has(t)) continue;
    if (slot >= 4) break;
    const boxEl = pvBoxEls[slot];
    const destEl = pvDestEls[slot];
    boxEl.hidden = false;
    destEl.hidden = false;
    boxEl.style.width = cell - 4 + 'px';
    boxEl.style.height = cell - 4 + 'px';
    boxEl.style.transform = `translate(${pad + vx(bx) * cell + 2}px, ${pad + vy(by) * cell + 2}px)`;
    destEl.style.width = cell - 6 + 'px';
    destEl.style.height = cell - 6 + 'px';
    destEl.style.transform = `translate(${pad + vx(tx) * cell + 3}px, ${pad + vy(ty) * cell + 3}px)`;
    destEl.dataset.dir = String(d);
    slot++;
  }
  for (let i = slot; i < 4; i++) {
    pvBoxEls[i].hidden = true;
    pvDestEls[i].hidden = true;
  }
}

function place(el, x, y, cell, pad, inset) {
  const size = cell - inset * 2;
  el.style.width = size + 'px';
  el.style.height = size + 'px';
  el.style.transform = `translate(${pad + x * cell + inset}px, ${pad + y * cell + inset}px)`;
}

function layout() {
  const lv = level;
  const wrap = boardWrap.getBoundingClientRect();
  const visible = (el) => (el && el.offsetParent !== null ? el.offsetHeight : 0);
  const reserve =
    visible(document.querySelector('.controls')) +
    visible(document.getElementById('dpad')) +
    visible(document.querySelector('.foot')) +
    26;
  const top = Math.max(0, wrap.top);
  const availW = Math.min(window.innerWidth - 20, 880);
  const availH = Math.max(120, window.innerHeight - top - reserve);
  // One scale for both axes so cells stay square: the smaller of the width and
  // the height the layout actually leaves, divided by the larger dimension.
  const fit = (pad) => Math.min((availW - pad * 2) / viewBox.w, (availH - pad * 2) / viewBox.h);
  let pad = 10;
  let cell = Math.min(62, Math.floor(fit(pad)));
  if (cell < 14) {
    pad = 4;
    cell = Math.min(62, Math.floor(fit(pad)));
  }
  cell = Math.max(8, cell);
  boardCell = cell;
  boardPad = pad;
  boardEl.style.width = viewBox.w * cell + pad * 2 + 'px';
  boardEl.style.height = viewBox.h * cell + pad * 2 + 'px';
  for (const el of tiles) place(el, vx(+el.dataset.x), vy(+el.dataset.y), cell, pad, 1);
  for (let i = 0; i < boxEls.length; i++) {
    const c = boxCells[i];
    place(boxEls[i], vx(c % lv.w), vy((c - (c % lv.w)) / lv.w), cell, pad, 2);
    boxEls[i].classList.toggle('on', Boolean(lv.goals[c]));
    boxEls[i].style.zIndex = '2';
  }
  const px = state.player % lv.w;
  place(playerEl, vx(px), vy((state.player - px) / lv.w), cell, pad, Math.max(1, Math.round(cell * 0.14)));
  playerEl.style.zIndex = '3';
  updatePreview();
}

function syncPieces() {
  const lv = level;
  const { cell, pad } = geometry();
  for (let i = 0; i < boxEls.length; i++) {
    const c = boxCells[i];
    place(boxEls[i], vx(c % lv.w), vy((c - (c % lv.w)) / lv.w), cell, pad, 2);
    boxEls[i].classList.toggle('on', Boolean(lv.goals[c]));
  }
  const px = state.player % lv.w;
  place(playerEl, vx(px), vy((state.player - px) / lv.w), cell, pad, Math.max(1, Math.round(cell * 0.14)));
  updatePreview();
}

// ---------------------------------------------------------------- hud + level flow
// Display order for the picker: the graded ramp first, the author's collection
// last. Data order never changes, so absolute ids and every stored record stay
// exactly where they are.
const PACK_ORDER = ['warmup', 'going', 'thinking', 'sharper', 'tricky', 'deep', 'steep', 'summit', 'knots', 'iron', 'undertow', 'bedrock', 'master'];

function orderedCollections() {
  const rank = (id) => {
    const i = PACK_ORDER.indexOf(id);
    return i === -1 ? PACK_ORDER.length : i;
  };
  return COLLECTIONS.filter((c) => c.count > 0).slice().sort((a, b) => rank(a.id) - rank(b.id));
}

function packPosition(index) {
  let acc = 0;
  for (const col of COLLECTIONS) {
    if (col.count <= 0) continue;
    if (index < acc + col.count) return { col, pos: index - acc + 1, count: col.count };
    acc += col.count;
  }
  const col = COLLECTIONS.find((c) => c.count > 0) || COLLECTIONS[0];
  return { col, pos: index + 1, count: LEVELS.length };
}

// Packs open as you finish the one before them, in the order the picker shows.
// A pack's rule is printed next to it rather than left to a grey button, and a
// direct link to a level still opens it: the lock is the progression, not a wall.
function packRange(col) {
  let start = 0;
  for (const c of COLLECTIONS) {
    if (c.id === col.id) break;
    start += c.count;
  }
  return { start, count: col.count };
}

function packDone(col) {
  const { start, count } = packRange(col);
  const best = store.best || {};
  let done = 0;
  for (let i = start; i < start + count; i++) if (best[i]) done++;
  return done;
}

function packUnlocked(col) {
  const order = orderedCollections();
  const at = order.findIndex((c) => c.id === col.id);
  if (at <= 0) return true;
  const prev = order[at - 1];
  return packDone(prev) >= prev.count;
}

/** The pack that has to be finished before this one, or null when it is open. */
function packBlocker(col) {
  const order = orderedCollections();
  const at = order.findIndex((c) => c.id === col.id);
  if (at <= 0) return null;
  const prev = order[at - 1];
  return packDone(prev) >= prev.count ? null : prev;
}

function updateHud() {
  // The number a player reads is the position inside the pack; the absolute
  // index stays the key for records, links and anything posted.
  const { col, pos, count } = packPosition(levelIndex);
  $('hud-collection').textContent = isMission() ? t(lang, 'mission') : col.name[lang] || col.name.en;
  $('hud-number').textContent = t(lang, 'levelOf', { n: pos, total: count });
  $('stat-moves').textContent = String(state.moves);
  $('stat-pushes').textContent = String(state.pushes);
  $('stat-par').textContent = String(LEVELS[levelIndex].par);
  $('stat-time').textContent = lb.formatClock(elapsed);
  const best = (store.best || {})[levelIndex];
  $('stat-best').textContent = best ? lb.formatClock(best.time) : '–';
  updateStanding();
}

function loadLevel(index, opts = {}) {
  stopReplay();
  levelIndex = clampLevel(index);
  level = parseLevel(LEVELS[levelIndex].rows);
  state = createState(level);
  moveList = [];
  solvedThisRun = false;
  elapsed = 0;
  stopTimer();
  $('win-card').hidden = true;
  $('hint-arrow').hidden = true;
  buildBoard();
  loaded = true;
  updateHud();
  store.lastLevel = levelIndex;
  saveStore();
  if (!opts.silent && location.hash !== `#/play/${levelIndex + 1}`) {
    history.replaceState(null, '', `#/play/${levelIndex + 1}`);
  }
}

function startTimer() {
  if (running) return;
  running = true;
  startAt = Date.now() - elapsed;
  timerId = window.setInterval(() => {
    elapsed = Date.now() - startAt;
    $('stat-time').textContent = lb.formatClock(elapsed);
  }, 250);
}
function stopTimer() {
  running = false;
  if (timerId) window.clearInterval(timerId);
  timerId = 0;
}

// ------------------------------------------------------- local player records
// A player is a browser, not an account: a random id made on the first visit and
// kept in local storage. There is no sign-in, no name prompt, and nothing to
// fill in before the first level - open the page, solve a level, appear on the
// board. The same id is what keeps progress when the player comes back.
function newPlayerId() {
  const rnd =
    globalThis.crypto && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 8) + Date.now().toString(36);
  return 'p_' + rnd;
}
if (!store.playerId) {
  store.playerId = newPlayerId();
  saveStore();
}
// The board has one shape whether the entries come from this device or from the
// scores repo: level, time, moves, pushes. Local records are written in that
// same shape, so a board that can be posted to later has nothing to retype.
const DEFAULT_PROFILE = '__you';

// Times set before players had ids were stored under a typed name. Move them
// under this browser's id once, so nobody loses what they already did.
if (!store.migratedToPlayerId) {
  store.local = store.local || {};
  const legacy = Object.keys(store.local).filter((k) => k === DEFAULT_PROFILE || k === store.profile);
  if (legacy.length) {
    store.local[store.playerId] = store.local[store.playerId] || {};
    for (const k of legacy) {
      for (const [lvl, rec] of Object.entries(store.local[k] || {})) {
        const prev = store.local[store.playerId][lvl];
        if (!prev || rec.timeMs < prev.timeMs) store.local[store.playerId][lvl] = rec;
      }
      delete store.local[k];
    }
  }
  store.migratedToPlayerId = true;
  saveStore();
}

function profileKey() {
  return store.playerId;
}

function displayName(key) {
  if (key === store.playerId) return store.profile || t(lang, 'youName');
  if (typeof key === 'string' && key.startsWith('p_')) return `${t(lang, 'guestName')} ${key.slice(-4).toUpperCase()}`;
  return key;
}

function profileName() {
  return displayName(profileKey());
}

function localEntries() {
  const all = store.local || {};
  const out = [];
  for (const [name, levels] of Object.entries(all)) {
    for (const [idx, e] of Object.entries(levels)) {
      out.push({
        level: Number(idx) + 1,
        login: displayName(name),
        timeMs: e.timeMs,
        movesCount: e.moves,
        pushes: e.pushes,
        ts: e.at,
        issue: -1,
        moves: e.moveList || '',
        local: true,
      });
    }
  }
  return out;
}

function localBoard(sort = 'time') {
  return lb.boardFor(localEntries(), levelIndex, profileName(), sort);
}

function recordEntry(index, entry) {
  const name = store.playerId;
  store.local = store.local || {};
  store.local[name] = store.local[name] || {};
  const prev = store.local[name][index];
  if (!prev || entry.timeMs < prev.timeMs) store.local[name][index] = entry;
  saveStore();
}

// Two boards, two voices. On this device "only your time" is true, because the
// board is this browser. On the shared board the same sentence reads as though
// the board were yours when it is other people's, so the shared board talks about
// the field instead of about you.
function standingHeadline(board, shared) {
  if (shared) {
    if (!board.total) return '';
    if (board.total < 2) return t(lang, 'fieldOne');
    if (!board.mine) return t(lang, 'notOnBoard');
    return t(lang, 'rankLine', { rank: board.rank, total: board.total });
  }
  if (!board.mine) return t(lang, 'notOnBoard');
  if (board.total < 2) return t(lang, 'onlyYou');
  return t(lang, 'rankLine', { rank: board.rank, total: board.total });
}

function standingDetail(board) {
  if (!board.mine) return '';
  if (board.total < 2) return '';
  if (board.percentile === null) return t(lang, 'tooFew', { n: board.total });
  return t(lang, 'aheadLine', { pct: board.percentile });
}

function parBand(collection) {
  let acc = 0;
  for (const col of COLLECTIONS) {
    if (col.id === collection.id) break;
    acc += col.count;
  }
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = acc; i < acc + collection.count; i++) {
    lo = Math.min(lo, LEVELS[i].par);
    hi = Math.max(hi, LEVELS[i].par);
  }
  return lo === hi ? `${lo}` : `${lo}-${hi}`;
}

function packLabel(index) {
  const { col, pos, count } = packPosition(index);
  return `${col.name[lang] || col.name.en} · ${t(lang, 'levelOf', { n: pos, total: count })}`;
}

function updateStanding() {
  const el = $('standing-line');
  if (!el) return;
  const board = localBoard();
  // Nothing recorded here yet: stay quiet rather than greeting a new player
  // with a line about not being on a board.
  if (!board.mine && !board.first) {
    el.textContent = '';
    return;
  }
  const bits = [standingHeadline(board), standingDetail(board)].filter(Boolean);
  if (board.first) bits.push(t(lang, 'firstSolver') + ': ' + board.first.login);
  el.textContent = bits.join(' · ');
}

function starsFor(pushes, par) {
  const p = Math.max(1, par);
  if (pushes <= p + Math.ceil(p * 0.1)) return 3;
  if (pushes <= p + Math.ceil(p * 0.35)) return 2;
  return 1;
}

function attemptMove(dir) {
  if (replaying) return;
  if (solvedThisRun) return;
  if (!running) startTimer();
  if (!move(state, dir)) return;
  const entry = state.history[state.history.length - 1];
  if (entry.boxFrom >= 0) {
    const i = boxCells.indexOf(entry.boxFrom);
    if (i >= 0) boxCells[i] = entry.boxTo;
  }
  moveList.push(DIR_CHARS[dir]);
  syncPieces();
  updateHud();
  if (isSolved(state)) finishLevel();
}

function finishLevel() {
  // The interval only ticks four times a second, so take the exact time now
  // rather than recording a value up to 250ms stale.
  if (running) elapsed = Date.now() - startAt;
  stopTimer();
  solvedThisRun = true;
  const stars = starsFor(state.pushes, LEVELS[levelIndex].par);
  const prev = (store.best || {})[levelIndex];
  const isBest = !prev || elapsed < prev.time;
  if (isBest) {
    store.best = store.best || {};
    store.best[levelIndex] = { time: elapsed, moves: state.moves, pushes: state.pushes, stars, at: Date.now() };
    saveStore();
  } else if (prev && stars > (prev.stars || 0)) {
    prev.stars = stars;
    saveStore();
  }
  $('win-stars').textContent = '★'.repeat(stars) + '☆'.repeat(3 - stars);
  $('win-body').textContent = t(lang, 'solvedBody', { par: LEVELS[levelIndex].par });
  recordEntry(levelIndex, {
    timeMs: elapsed,
    moves: state.moves,
    pushes: state.pushes,
    at: Date.now(),
    moveList: moveList.join(''),
  });
  publishSolve();
  $('win-best').hidden = !isBest;
  $('win-card').hidden = false;
  updatePreview();
  updateHud();
  updateStanding();
}

// ------------------------------------------------------- the shared board
// A player is this browser, so a solve goes on the shared board with no prompt
// and no sign-in. The name is whatever the player typed, or "Player ABCD" from
// the id; it is published in English so one board reads the same in both
// languages.
function publishName() {
  return (store.profile || '').trim().slice(0, 24) || 'Player ' + store.playerId.slice(-4).toUpperCase();
}

// The checks drive the real page, and a check must never put its own entries on
// the live board: ?nopublish=1 turns the write off and leaves everything else on.
const NO_PUBLISH = new URLSearchParams(location.search).has('nopublish');

function publishSolve() {
  if (!store.playerId || NO_PUBLISH) return;
  scoreState = { ...scoreState, status: 'idle', entries: [] };
  shared
    .publishEntry({
      playerId: store.playerId,
      name: publishName(),
      levelIndex,
      timeMs: elapsed,
      pushes: state.pushes,
      moves: state.moves,
      movesString: moveList.join(''),
      ts: Date.now(),
    })
    .catch(() => {
      /* the board is a shared extra, never a blocker: the local record stands */
    });
}

function undoMove() {
  if (replaying || solvedThisRun) return;
  if (!undo(state)) return;
  moveList.pop();
  resetPieces();
  updateHud();
}

function restartLevel() {
  loadLevel(levelIndex);
}

/** Next walks the pack and stops where the next pack is still locked. */
function nextLevel() {
  const next = levelIndex + 1;
  if (next >= LEVELS.length) return;
  const target = packPosition(next).col;
  const blocker = packBlocker(target);
  if (blocker) {
    flashNote(t(lang, 'packLocked', { pack: blocker.name[lang] || blocker.name.en, done: packDone(blocker), total: blocker.count }));
    return;
  }
  loadLevel(next);
}

// ---------------------------------------------------------------- input
document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const tag = (e.target && e.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  const key = e.key.toLowerCase();
  const map = { arrowup: 0, w: 0, arrowright: 1, d: 1, arrowdown: 2, s: 2, arrowleft: 3, a: 3 };
  if (key in map) {
    e.preventDefault();
    attemptMove(map[key]);
    return;
  }
  if (key === 'z' || key === 'u' || key === 'backspace') {
    e.preventDefault();
    undoMove();
  } else if (key === 'r') {
    restartLevel();
  } else if (key === 'n') {
    loadLevel(levelIndex + 1);
  } else if (key === 'escape') {
    if (replaying) stopReplay();
    else closeSheet();
  } else if (key === 'h') {
    showHint();
  }
});

let touchStart = null;
boardEl.addEventListener('pointerdown', (e) => {
  touchStart = { x: e.clientX, y: e.clientY };
});
boardEl.addEventListener('pointerup', (e) => {
  if (!touchStart) return;
  const dx = e.clientX - touchStart.x;
  const dy = e.clientY - touchStart.y;
  touchStart = null;
  if (Math.abs(dx) < 18 && Math.abs(dy) < 18) return;
  if (Math.abs(dx) > Math.abs(dy)) attemptMove(dx > 0 ? 1 : 3);
  else attemptMove(dy > 0 ? 2 : 0);
});

for (const pad of document.querySelectorAll('.pad')) {
  pad.addEventListener('click', () => attemptMove(Number(pad.dataset.dir)));
}

$('btn-undo').addEventListener('click', undoMove);
$('btn-restart').addEventListener('click', restartLevel);
$('btn-next').addEventListener('click', nextLevel);
$('btn-hint').addEventListener('click', showHint);
$('btn-levels').addEventListener('click', () => { location.hash = '#/levels'; });
$('btn-scores').addEventListener('click', () => { location.hash = '#/scores'; });
$('btn-theme').addEventListener('click', () => {
  theme = theme === 'dark' ? 'light' : 'dark';
  store.theme = theme;
  saveStore();
  applyTheme();
});
$('btn-lang').addEventListener('click', () => {
  lang = lang === 'ar' ? 'en' : 'ar';
  store.lang = lang;
  saveStore();
  applyI18n();
});
$('btn-win-next').addEventListener('click', nextLevel);
$('btn-win-scores').addEventListener('click', () => { location.hash = '#/scores'; });
$('btn-win-replay').addEventListener('click', restartLevel);
$('btn-stop-replay').addEventListener('click', stopReplay);
for (const el of document.querySelectorAll('[data-close-sheet]')) el.addEventListener('click', closeSheet);
window.addEventListener('resize', () => layout());

// ---------------------------------------------------------------- hint
function showHint() {
  if (replaying || solvedThisRun) return;
  const btn = $('btn-hint');
  btn.disabled = true;
  btn.textContent = t(lang, 'hintThinking');
  window.setTimeout(() => {
    const snapshot = { player: state.player, boxes: new Set(state.boxes) };
    let sol = null;
    try {
      sol = solve(level, snapshot, { maxNodes: 150000 });
    } catch {
      sol = null;
    }
    btn.disabled = false;
    btn.textContent = t(lang, 'hint');
    const arrow = $('hint-arrow');
    if (!sol || !sol.dirs.length) {
      arrow.hidden = true;
      flashNote(t(lang, 'hintNone'));
      return;
    }
    const dir = sol.dirs[0];
    const inner = arrow.querySelector('span');
    inner.textContent = '▲';
    inner.style.display = 'block';
    inner.style.transform = `rotate(${dir * 90}deg)`;
    arrow.hidden = false;
    window.clearTimeout(showHint.t);
    showHint.t = window.setTimeout(() => {
      arrow.hidden = true;
    }, 1800);
  }, 30);
}

function flashNote(text) {
  const el = document.createElement('div');
  el.className = 'replay-banner';
  el.textContent = text;
  boardWrap.appendChild(el);
  window.setTimeout(() => el.remove(), 2600);
}

// ---------------------------------------------------------------- sheets
function openSheet(view) {
  sheetView = view;
  sheet.hidden = false;
  renderSheet();
}
function closeSheet() {
  sheet.hidden = true;
  sheetView = null;
  if (location.hash.startsWith('#/levels') || location.hash.startsWith('#/scores') || location.hash.startsWith('#/about')) {
    history.replaceState(null, '', `#/play/${levelIndex + 1}`);
  }
}

function renderSheet() {
  if (!sheetView) return;
  if (sheetView === 'levels') return renderLevels();
  if (sheetView === 'scores') return renderScores();
  if (sheetView === 'about') return renderAbout();
}

function renderLevels() {
  sheetTitle.textContent = t(lang, 'chooseLevel');
  const best = store.best || {};
  const solvedCount = Object.keys(best).length;
  const parts = [`<p class="note">${t(lang, 'solvedCount', { done: solvedCount, total: LEVELS.length })}</p>`];
  const daily = dailyIndex();
  parts.push(
    `<p class="section-title">${t(lang, 'mission')}</p><div class="field"><button class="btn primary" data-go="${daily}">${t(lang, 'mission')} · ${packLabel(daily)}</button></div><p class="note">${t(lang, 'missionToday')}</p>`
  );
  let acc = 0;
  for (const col of orderedCollections()) {
    const start = COLLECTIONS.slice(0, COLLECTIONS.findIndex((c) => c.id === col.id)).reduce((n, c) => n + c.count, 0);
    acc = start + col.count;
    let done = 0;
    for (let i = start; i < start + col.count; i++) if (best[i]) done++;
    const blocker = packBlocker(col);
    const cells = [];
    for (let i = start; i < start + col.count; i++) {
      const b = best[i];
      const cls = 'level-btn' + (b ? ' solved' : '') + (i === levelIndex ? ' current' : '') + (blocker ? ' locked' : '');
      const stars = b ? '★'.repeat(b.stars || 1) : '';
      // No glyph in the cell: an emoji at this size renders differently on every
      // platform. The dimming plus the line above the grid says it plainly.
      const label = `<span class="s">${blocker ? '' : stars}</span>${i - start + 1}`;
      cells.push(`<button class="${cls}"${blocker ? ' disabled aria-disabled="true"' : ` data-go="${i}"`}>${label}</button>`);
    }
    const lockNote = blocker
      ? `<p class="note">${t(lang, 'packLocked', { pack: blocker.name[lang] || blocker.name.en, done: packDone(blocker), total: blocker.count })}</p>`
      : '';
    // Where the levels came from belongs under the pack name, before the grid:
    // after sixty buttons it is a footnote nobody scrolls to.
    const byNote = col.by ? `<p class="note">${col.by}</p>` : '';
    parts.push(
      `<div class="collection-block"><div class="collection-head"><h3>${col.name[lang] || col.name.en}</h3><span>${t(lang, 'collectionProgress', { done, total: col.count })} · par ${parBand(col)}</span></div>${byNote}${lockNote}<div class="level-grid">${cells.join('')}</div></div>`
    );
  }
  sheetBody.innerHTML = parts.join('');
  for (const btn of sheetBody.querySelectorAll('[data-go]')) {
    btn.addEventListener('click', () => {
      const i = Number(btn.dataset.go);
      closeSheet();
      loadLevel(i);
    });
  }
}

function renderAbout() {
  sheetTitle.textContent = t(lang, 'aboutTitle');
  sheetBody.innerHTML = `
    <p>${t(lang, 'aboutBody', { count: LEVELS.length })}</p>
    <ul class="about-list">
      <li>${t(lang, 'ruleHelp')}</li>
      <li>${t(lang, 'keyboardHelp')}</li>
      <li>${t(lang, 'touchHelp')}</li>
      <li>${t(lang, 'parNote')} ${t(lang, 'starNote')}</li>
    </ul>
    <p class="section-title">${t(lang, 'credits')}</p>
    <ul class="about-list">
      <li>${t(lang, 'creditsMicroban')}</li>
      <li>${t(lang, 'creditsGenerated')}</li>
      <li>${t(lang, 'creditsBoxoban')}</li>
    </ul>
    <p class="note">${t(lang, 'scoresNote')}</p><p class="note">${t(lang, 'guestNote')}</p>`;
}

function renderScores() {
  sheetTitle.textContent = t(lang, 'leaderboard') + ' · ' + packLabel(levelIndex);
  const parts = [];

  // On this device: works with no network, and holds the same records that go
  // to GitHub, so the comparison reads the same either way.
  const local = localBoard(scoreState.sort);
  parts.push(`<p class="section-title">${t(lang, 'localBoard')}</p>`);
  if (!local.ranked.length) {
    parts.push(`<p class="empty">${t(lang, 'noScores')}</p>`);
  } else {
    parts.push('<div class="board-list">');
    local.fastest.forEach((entry, i) => {
      parts.push(
        `<div class="board-row${entry.login === profileName() ? ' you' : ''}"><span class="pos">${i + 1}</span><span class="who">${escapeHtml(entry.login)}</span><span class="tm">${lb.formatClock(entry.timeMs)}</span><span class="mp">${entry.pushes}p · ${entry.movesCount}m</span></div>`
      );
    });
    parts.push('</div>');
    if (local.first) {
      parts.push(
        `<p class="note">${t(lang, 'firstSolver')}: ${escapeHtml(local.first.login)} · ${new Date(local.first.ts).toLocaleDateString(lang === 'ar' ? 'ar' : undefined)}</p>`
      );
    }
    parts.push(
      `<div class="standing"><div class="big">${standingHeadline(local)}</div>${standingDetail(local) ? `<p class="note">${standingDetail(local)}</p>` : ''}</div>`
    );
  }
  parts.push(`<p class="note">${t(lang, 'localNote')}</p>`);
  parts.push(
    `<div class="field"><input id="profile-input" value="${escapeHtml(store.profile || '')}" placeholder="${escapeHtml(t(lang, 'youName'))}" aria-label="${t(lang, 'playingAs')}"><button class="btn" id="btn-profile">${t(lang, 'playingAs')}</button></div>`
  );

  // Everyone: the GitHub board, once it can be reached.
  parts.push(`<p class="section-title">${t(lang, 'globalBoard')}</p>`);
  parts.push(
    `<div class="field"><button class="btn ${scoreState.sort === 'time' ? 'primary' : 'ghost'}" data-sort="time">${t(lang, 'time')} <span class="mp">(${t(lang, 'reported')})</span></button><button class="btn ${scoreState.sort === 'moves' ? 'primary' : 'ghost'}" data-sort="moves">${t(lang, 'moves')} <span class="mp">(${t(lang, 'verified')})</span></button><button class="btn ${scoreState.sort === 'pushes' ? 'primary' : 'ghost'}" data-sort="pushes">${t(lang, 'pushes')} <span class="mp">(${t(lang, 'verified')})</span></button></div>`
  );
  if (scoreState.status === 'loading') {
    parts.push(`<p class="empty">${t(lang, 'loading')}</p>`);
  } else if (scoreState.status === 'saved') {
    parts.push(
      `<p class="empty">${t(lang, 'savedCopy', { date: scoreState.takenAt ? new Date(scoreState.takenAt).toLocaleDateString(lang === 'ar' ? 'ar' : undefined) : t(lang, 'unknownDate') })}</p>`
    );
    const saved = shared.rankBoard(scoreState.entries, levelIndex, store.playerId, scoreState.sort);
    if (saved.ranked.length) {
      parts.push('<div class="board-list">');
      saved.fastest.forEach((entry, i) => {
        parts.push(
          `<div class="board-row"><span class="pos">${i + 1}</span><span class="who">${escapeHtml(entry.login)}</span><span class="tm">${lb.formatClock(entry.timeMs)}</span><span class="mp">${entry.pushes}p · ${entry.movesCount}m</span></div>`
        );
      });
      parts.push('</div>');
    }
    parts.push(`<p class="note">${t(lang, 'sharedNote')}</p>`);
  } else if (scoreState.status === 'error' || scoreState.status === 'unreachable') {
    parts.push(`<p class="empty">${t(lang, 'scoresError')}</p><p class="note">${escapeHtml(scoreState.error || t(lang, 'scoresOffline'))}</p>`);
  } else {
    const board = shared.rankBoard(scoreState.entries, levelIndex, store.playerId, scoreState.sort);
    if (!board.ranked.length) {
      parts.push(`<p class="empty">${t(lang, 'noScores')}</p>`);
    } else {
      parts.push('<div class="board-list">');
      board.fastest.forEach((entry, i) => {
        parts.push(
          `<div class="board-row${entry.playerId === store.playerId ? ' you' : ''}"><span class="pos">${i + 1}</span><span class="who">${escapeHtml(entry.login)}</span><span class="tm">${lb.formatClock(entry.timeMs)}</span><span class="mp">${entry.pushes}p · ${entry.movesCount}m <button class="btn tiny" data-watch="${escapeHtml(entry.playerId)}">${t(lang, 'replay')}</button></span></div>`
        );
      });
      parts.push('</div>');
      if (board.first) {
        parts.push(
          `<p class="note">${t(lang, 'firstSolver')}: ${escapeHtml(board.first.login)} · ${new Date(board.first.ts).toLocaleDateString(lang === 'ar' ? 'ar' : undefined)}</p>`
        );
      }
      const headline = standingHeadline(board, true);
      if (headline) parts.push(`<div class="standing"><div class="big">${headline}</div>${standingDetail(board, true) ? `<p class="note">${standingDetail(board, true)}</p>` : ''}</div>`);
    }
    parts.push(`<p class="note">${t(lang, 'verifyFirst')} ${t(lang, 'scoresNote')}</p>`);
    parts.push(`<p class="note">${t(lang, 'sharedNote')}</p>`);
  }

  sheetBody.innerHTML = parts.join('');
  for (const btn of sheetBody.querySelectorAll('[data-sort]')) {
    btn.addEventListener('click', () => {
      scoreState.sort = btn.dataset.sort;
      renderScores();
    });
  }
  for (const btn of sheetBody.querySelectorAll('[data-watch]')) {
    btn.addEventListener('click', () => {
      const entry = scoreState.entries.find((e) => e.playerId === btn.dataset.watch);
      if (entry) replayEntry(entry);
    });
  }
  const profileBtn = $('btn-profile');
  if (profileBtn) {
    profileBtn.addEventListener('click', () => {
      const input = $('profile-input');
      const name = (input.value || '').trim().slice(0, 24);
      store.profile = name || undefined;
      if (!name) {
        saveStore();
        updateStanding();
        renderScores();
        return;
      }
      saveStore();
      updateStanding();
      renderScores();
      flashNote(t(lang, 'profileSet'));
    });
  }
}

async function loadScores() {
  scoreState.status = 'loading';
  renderScores();
  try {
    // boardEntries answers { valid, rejected, ok, source }: `valid` is what the
    // panel shows, and `source` says whether it is the live board or a saved copy.
    const { valid: entries, rejected, ok, source, takenAt } = await shared.boardEntries(levelIndex);
    scoreState = {
      ...scoreState,
      status: ok ? 'ready' : source === 'snapshot' ? 'saved' : 'unreachable',
      entries,
      rejected: rejected || 0,
      takenAt,
    };
  } catch (err) {
    scoreState = { ...scoreState, status: 'error', error: String(err.message || err) };
  }
  renderScores();
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------------------------------------------------------------- replay
const sleep = (ms) => new Promise((r) => window.setTimeout(r, ms));

async function replayEntry(entry) {
  closeSheet();
  if (entry.level !== levelIndex + 1) {
    loadLevel(entry.level - 1, { silent: true });
  }
  const prev = { state, moveList, elapsed, running };
  stopTimer();
  replaying = true;
  $('replay-banner').hidden = false;
  $('replay-text').textContent = t(lang, 'replaying') + ' — ' + entry.login;
  $('win-card').hidden = true;
  state = createState(level);
  resetPieces();
  const step = Math.max(35, Math.min(140, Math.round(4000 / Math.max(12, entry.moves.length))));
  for (const ch of entry.moves) {
    if (!replaying) break;
    const dir = DIR_CHARS.indexOf(ch);
    if (dir < 0) continue;
    if (!move(state, dir)) break;
    const e = state.history[state.history.length - 1];
    if (e.boxFrom >= 0) {
      const i = boxCells.indexOf(e.boxFrom);
      if (i >= 0) boxCells[i] = e.boxTo;
    }
    syncPieces();
    await sleep(step);
  }
  if (replaying) await sleep(700);
  stopReplay();
  state = prev.state;
  moveList = prev.moveList;
  elapsed = prev.elapsed;
  running = false;
  resetPieces();
  updateHud();
  if (prev.running && !solvedThisRun) startTimer();
}

function stopReplay() {
  if (!replaying) {
    $('replay-banner').hidden = true;
    return;
  }
  replaying = false;
  $('replay-banner').hidden = true;
}

// ---------------------------------------------------------------- daily + routing
// ---------------------------------------------------------------- the mission
// One room a day, the same room for everybody, derived from the date alone so no
// server is involved. The pool is the hard packs, and the order is one fixed
// shuffle of it, so a room comes back exactly once every pool-length days: the
// shortest gap between two showings is the whole pool, and every room in it
// appears once per cycle. Turns over at 00:00 UTC.
// Named on purpose, not "the last N packs". Adding a pack does NOT add it to the
// mission: this list decides what every player sees on a given day, and changing
// it changes today's room for everyone. A new pack joins only by being added here
// deliberately.
const MISSION_PACKS = ['summit', 'knots'];
const MISSION_MS = 86400000;

function missionPool() {
  const out = [];
  for (const id of MISSION_PACKS) {
    const col = COLLECTIONS.find((c) => c.id === id && c.count > 0);
    if (!col) continue;
    const { start, count } = packRange(col);
    for (let i = start; i < start + count; i++) out.push(i);
  }
  if (!out.length) {
    const col = orderedCollections().slice(-1)[0];
    const { start, count } = packRange(col);
    for (let i = start; i < start + count; i++) out.push(i);
  }
  return out;
}

function missionSeed(n) {
  return function () {
    n = (n + 0x6d2b79f5) >>> 0;
    let t = Math.imul(n ^ (n >>> 15), 1 | n);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One fixed order for the pool: no date arithmetic, so it cannot drift. */
function missionOrder() {
  const order = missionPool();
  const rng = missionSeed(0x9e3779b9);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

/** The level for a moment in time: the UTC date, so it turns over at 00:00 UTC. */
function missionAt(now) {
  const order = missionOrder();
  const day = Math.floor(now / MISSION_MS);
  return order[((day % order.length) + order.length) % order.length];
}

function dailyIndex() {
  return missionAt(Date.now());
}

function isMission() {
  return levelIndex === dailyIndex();
}

function route() {
  const hash = location.hash || '';
  const play = hash.match(/^#\/play\/(\d+)$/);
  if (play) {
    const i = clampLevel(Number(play[1]) - 1);
    if (!loaded || i !== levelIndex || sheetView) {
      sheet.hidden = true;
      sheetView = null;
      loadLevel(i, { silent: true });
    }
    return;
  }
  if (hash.startsWith('#/levels')) {
    openSheet('levels');
    return;
  }
  if (hash.startsWith('#/scores')) {
    openSheet('scores');
    loadScores();
    return;
  }
  if (hash.startsWith('#/about')) {
    openSheet('about');
    return;
  }
  if (hash.startsWith('#/daily')) {
    loadLevel(dailyIndex());
    return;
  }
  loadLevel(levelIndex, { silent: true });
}

// ---------------------------------------------------------------- boot
// Shareable deep links: ?lang=ar&theme=dark&level=12
const params = new URLSearchParams(location.search);
if (params.get('lang') === 'ar' || params.get('lang') === 'en') lang = params.get('lang');
if (params.get('theme') === 'dark' || params.get('theme') === 'light') theme = params.get('theme');
if (params.get('level')) levelIndex = clampLevel(Number(params.get('level')) - 1);
applyTheme();
applyI18n();
if (!location.hash) history.replaceState(null, '', `#/play/${levelIndex + 1}`);
route();
shared.touchIndex().catch(() => {});
window.addEventListener('hashchange', route);

// Test hook: used by tests/browser.html to drive the real UI headlessly.
window.__sandouq = {
  LEVELS,
  getBoard: () => ({ cell: boardCell, pad: boardPad, viewBox: { ...viewBox } }),
  loadLevel,
  attemptMove,
  undoMove,
  getState: () => state,
  getLevelIndex: () => levelIndex,
  getMoveList: () => moveList.slice(),
  isSolved: () => solvedThisRun,
  finishLevel,
  dailyIndex,
  missionAt,
  missionPool: () => missionPool(),
  localBoard: (sort) => localBoard(sort),
  getPlayerId: () => store.playerId,
  packUnlocked: (id) => packUnlocked(COLLECTIONS.find((c) => c.id === id)),
  packBlocker: (id) => { const b = packBlocker(COLLECTIONS.find((c) => c.id === id)); return b ? b.id : null; },
  getScores: () => ({ status: scoreState.status, entries: scoreState.entries.length, error: scoreState.error }),
  boardEntries: (i) => shared.boardEntries(i),
  getStore: () => JSON.parse(JSON.stringify(store)),
  setProfile: (name) => {
    store.profile = name;
    saveStore();
    updateStanding();
  },
  profile: () => profileName(),
  standing: () => ($('standing-line') || {}).textContent || '',
  verifyAll: (solverSolve) => {
    const out = [];
    LEVELS.forEach((l, i) => {
      const parsed = parseLevel(l.rows);
      const sol = solverSolve(parsed, { player: parsed.player, boxes: parsed.boxes }, { maxNodes: 200000 });
      out.push({ index: i + 1, ok: Boolean(sol), par: sol ? sol.pushes : null, stored: l.par });
    });
    return out;
  },
};
