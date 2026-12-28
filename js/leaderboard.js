// leaderboard.js — the shared board, read-only.
//
// Entries live as issues in a public repo, because a static page has no
// database. Every entry carries its move list; nothing is shown until that move
// list has been replayed here and ends with the level solved.
//
// Reading needs no credentials: it is the public API on a public repo. Nothing
// in this file posts, signs in, or holds a secret, and the page has no field
// that accepts one.
import { LEVELS } from './levels.js';
import { parseLevel, replay } from './engine.js';
import { SCORES_REPO } from './config.js';

const API = 'https://api.github.com';
const CACHE_KEY = 'sandouq.scores.v1';
const CACHE_MS = 5 * 60 * 1000;
const LABEL = 'score';

function repoPath() {
  return `/repos/${SCORES_REPO.owner}/${SCORES_REPO.repo}`;
}

export function levelOf(entry) {
  return LEVELS[entry.level];
}

/** Parse one issue body into a candidate entry. */
export function parseEntry(issue) {
  const body = issue.body || '';
  const match = body.match(/\{[\s\S]*\}/);
  if (!match) return null;
  let data;
  try {
    data = JSON.parse(match[0]);
  } catch {
    return null;
  }
  const level = Number(data.level);
  if (!Number.isInteger(level) || level < 1 || level > LEVELS.length) return null;
  if (typeof data.moves !== 'string' || !data.moves.length || data.moves.length > 20000) return null;
  if (!/^[URDL]+$/.test(data.moves)) return null;
  return {
    level,
    moves: data.moves,
    timeMs: Math.max(0, Math.min(24 * 3600 * 1000, Number(data.timeMs) || 0)),
    login: (issue.user && issue.user.login) || 'unknown',
    avatar: (issue.user && issue.user.avatar_url) || '',
    ts: Date.parse(issue.created_at || issue.updated_at || '') || 0,
    issue: issue.number,
    url: issue.html_url || '',
  };
}

/**
 * Replay every entry. Moves and pushes come from the replay, never from the
 * entry, and anything that does not finish the level is dropped.
 */
export function verifyEntries(entries) {
  const valid = [];
  let rejected = 0;
  for (const entry of entries) {
    const level = LEVELS[entry.level - 1];
    if (!level) {
      rejected++;
      continue;
    }
    const parsed = parseLevel(level.rows);
    const result = replay(parsed, entry.moves);
    if (!result.solved) {
      rejected++;
      continue;
    }
    valid.push({ ...entry, movesCount: result.moves, pushes: result.pushes });
  }
  return { valid, rejected };
}

export async function fetchEntries() {
  const cached = readCache();
  if (cached) return { ...cached, cached: true };
  const res = await fetch(`${API}${repoPath()}/issues?state=all&labels=${LABEL}&per_page=100`, {
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (!res.ok) {
    const err = new Error(res.status === 404 ? 'repo-not-found' : 'http-' + res.status);
    err.status = res.status;
    throw err;
  }
  const issues = await res.json();
  const parsed = issues.map(parseEntry).filter(Boolean);
  const { valid, rejected } = verifyEntries(parsed);
  const payload = { entries: valid, rejected, fetchedAt: Date.now() };
  writeCache(payload);
  return { ...payload, cached: false };
}

function readCache() {
  try {
    const raw = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
    if (!raw || Date.now() - raw.fetchedAt > CACHE_MS) return null;
    return raw;
  } catch {
    return null;
  }
}

function writeCache(payload) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
  } catch {
    /* storage full or blocked: the board still works for this visit */
  }
}

export function clearCache() {
  try {
    localStorage.removeItem(CACHE_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Everything the board needs for one level.
 * `sort` is 'time' (reported, default) or 'pushes' (checked by replay).
 */
export function boardFor(entries, levelIndex, me, sort = 'time') {
  const all = entries.filter((e) => e.level === levelIndex + 1);
  const bestByLogin = new Map();
  for (const entry of all) {
    const prev = bestByLogin.get(entry.login);
    const better = !prev || (sort === 'time' ? entry.timeMs < prev.timeMs : entry.pushes < prev.pushes);
    if (better) bestByLogin.set(entry.login, entry);
  }
  const ranked = [...bestByLogin.values()].sort((a, b) =>
    sort === 'time' ? a.timeMs - b.timeMs || a.ts - b.ts : a.pushes - b.pushes || a.timeMs - b.timeMs
  );
  const first = all.slice().sort((a, b) => a.ts - b.ts || a.issue - b.issue)[0] || null;
  const mine = me ? bestByLogin.get(me) || null : null;
  const rank = mine ? ranked.findIndex((e) => e.login === me) + 1 : 0;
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

export function formatClock(ms) {
  const value = Math.max(0, Number(ms) || 0);
  // One rule, no boundary that disagrees with itself: tenths of a second under a
  // minute, minutes and seconds above it. A fast solve reads 0.4s, not 0:00.
  if (value < 60000) return (Math.round(value / 100) / 10).toFixed(1) + 's';
  const total = Math.floor(value / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
