// tools/suite.js — runs every browser check headlessly and prints what each said.
//
// The checks are pages: each one drives the real game in a frame and writes
// PASS/FAIL lines into #out. This serves the repo over http (ES modules do not
// load from file://), opens each page in headless Chrome, reads the DOM back,
// and fails the run on any FAIL or on a page that never finished.
//
//   node tools/suite.js                 # the whole suite
//   node tools/suite.js units guest      # just those pages
//   node tools/suite.js --budget=180000  # more virtual time for the slow ones
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = new URL('..', import.meta.url).pathname;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};

// Page, and how much virtual time it needs: the ones that walk all 345 levels
// take minutes of wall clock unless the clock is allowed to move.
const PAGES = [
  ['units', 60000],
  ['data', 60000],
  ['guest', 60000],
  ['compare', 60000],
  ['credentials', 60000],
  ['shared', 90000],
  ['panel', 120000],
  ['lock', 90000],
  ['mission', 90000],
  ['renumber', 90000],
  ['play', 180000],
  ['next-level', 60000],
  ['render', 300000],
  ['fit', 300000],
  ['live-play', 90000],
];

const args = process.argv.slice(2);
const budgetArg = args.find((a) => a.startsWith('--budget='));
const only = args.filter((a) => !a.startsWith('--'));
const budgetOverride = budgetArg ? Number(budgetArg.split('=')[1]) : 0;

const server = createServer(async (req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0].split('#')[0]);
  const path = url === '/' ? '/index.html' : url;
  const file = ROOT + path.replace(/^\/+/, '');
  if (!file.startsWith(ROOT)) {
    res.writeHead(403).end('no');
    return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found');
  }
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

function dump(page, budget) {
  return new Promise((resolve) => {
    const chrome = spawn(
      'google-chrome',
      [
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu',
        '--hide-scrollbars',
        '--window-size=1000,820',
        `--virtual-time-budget=${budget}`,
        '--dump-dom',
        `${base}/tests/${page}.html`,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    let out = '';
    let err = '';
    chrome.stdout.on('data', (d) => (out += d));
    chrome.stderr.on('data', (d) => (err += d));
    chrome.on('close', () => resolve({ out, err }));
  });
}

function textOf(html, id) {
  const m = html.match(new RegExp(`<pre id="${id}">([\\s\\S]*?)</pre>`));
  if (!m) return null;
  return m[1]
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

let failed = 0;
let checked = 0;
const started = Date.now();

// A workflow file is not JavaScript. One shipped with `//` comment lines, GitHub
// could not parse it, and the run failed with no jobs and no log to read - the
// only trace was a red mark on the commit. So the files are read here, before
// anything is pushed, and a line that starts a JavaScript comment fails the run.
if (!only.length || only.includes('workflows')) {
  checked++;
  const { readdir, readFile: rf } = await import('node:fs/promises');
  const dir = ROOT + '.github/workflows';
  const problems = [];
  let files = [];
  try {
    files = (await readdir(dir)).filter((f) => /\.ya?ml$/.test(f));
  } catch {
    problems.push('no .github/workflows directory');
  }
  for (const f of files) {
    const body = await rf(`${dir}/${f}`, 'utf8');
    if (!/^name:/m.test(body)) problems.push(`${f}: no name:`);
    if (!/^on:/m.test(body)) problems.push(`${f}: no on:`);
    if (!/^jobs:/m.test(body)) problems.push(`${f}: no jobs:`);
    let inBlock = false;
    body.split('\n').forEach((line, i) => {
      if (/^\s*run:\s*[|>]/.test(line)) inBlock = true;
      else if (inBlock && /^\s*\S/.test(line) && !/^\s{4,}/.test(line)) inBlock = false;
      if (inBlock) return;
      if (/^\s*\/\//.test(line)) problems.push(`${f}:${i + 1} starts with // - YAML comments are #`);
      if (/\t/.test(line)) problems.push(`${f}:${i + 1} has a tab`);
    });
  }
  console.log(`\n=== workflows === ${problems.length ? 'FAIL' : 'ok'} · ${files.length} file(s)${problems.length ? ', ' + problems.length + ' problem(s)' : ''}`);
  for (const p of problems.slice(0, 6)) console.log('  ' + p);
  if (problems.length) failed++;
}

for (const [page, defaultBudget] of PAGES) {
  if (only.length && !only.includes(page)) continue;
  checked++;
  const budget = budgetOverride || defaultBudget;
  const t0 = Date.now();
  const { out, err } = await dump(page, budget);
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  const text = textOf(out, 'out');
  const title = (out.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '';
  if (text === null) {
    // Pages that report through the title rather than a #out block.
    if (title && !/^SANDOUQ/.test(title)) {
      const bad = /FAIL/i.test(title);
      if (bad) failed++;
      console.log(`\n=== ${page} === ${bad ? 'FAIL' : 'ok'} ${secs}s · ${title}`);
      continue;
    }
    failed++;
    console.log(`\n=== ${page} === no #out (${secs}s) — the page did not finish`);
    console.log((err || out).split('\n').filter((l) => !/dbus|Failed to call method/.test(l)).slice(-4).join('\n'));
    continue;
  }
  const lines = text.split('\n').filter((l) => l.trim());
  // Some checks report a count rather than PASS lines: "failures: 432" is a
  // failure even though no line starts with FAIL.
  // Any page that reports a count of failures, wherever the number sits in the
  // line: "failures: 432", "failures 3", "360x640: failures 2 of 405".
  const countLine = (l) => /failures:?\s*[1-9]\d*/i.test(l) || /^\s*[1-9]\d*\s+(fail|failed)\b/i.test(l);
  const bad = lines.filter((l) => /^(FAIL|ERROR)/.test(l) || countLine(l));
  const passes = lines.filter((l) => /^PASS/.test(l)).length;
  const head = lines.find((l) => /^\d+ pass|failures|smallest cell|players:|board:|standing:/.test(l));
  console.log(`\n=== ${page} === ${bad.length ? 'FAIL' : 'ok'} ${secs}s · ${passes} pass, ${bad.length} fail${title && /FAIL/.test(title) ? ' · ' + title : ''}`);
  for (const l of lines) {
    if (/^(FAIL|ERROR)/.test(l)) console.log('  ' + l);
  }
  if (!lines.length) console.log('  (no output)');
  if (head) console.log('  ' + head);
  for (const l of lines) if (/failures/i.test(l) && l !== head) console.log('  ' + l);
  if (bad.length) failed++;
}

server.close();
console.log(`\n${checked} page(s), ${failed} with failures, ${((Date.now() - started) / 1000).toFixed(0)}s total`);
process.exit(failed ? 1 : 0);
