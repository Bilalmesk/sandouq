// tools/shot.js — take a screenshot at a real phone width.
//
// Chrome's --window-size does not set the layout viewport in this build: the page
// lays out at 500 wide and the shot is cropped to 360, which makes a board that
// fits look like it is hanging off the edge. So the page is framed at the size a
// phone gives it and the frame is what gets photographed.
//
//   node tools/shot.js out.png 'lang=en&level=362&nopublish=1' 360 760
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { extname } from 'node:path';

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
const [out, query = 'lang=en&level=1&nopublish=1', w = '360', h = '760'] = process.argv.slice(2);
if (!out) {
  console.log("usage: node tools/shot.js out.png 'lang=en&level=1' 360 760");
  process.exit(1);
}

const server = createServer(async (req, res) => {
  const path = decodeURIComponent((req.url || '/').split('?')[0]);
  const file = ROOT + (path === '/' ? 'index.html' : path.replace(/^\/+/, ''));
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
// scroll=bottom is an instruction to the framing page, not to the game: take it
// out of the game's query so the game does not see an unknown parameter.
// scroll=bottom and hash=/levels are instructions to the framing page, not to the
// game: take them out of the game's query so the game does not see them.
const scroll = (query.match(/(?:^|&)scroll=([^&]*)/) || [])[1];
const hash = (query.match(/(?:^|&)hash=([^&]*)/) || [])[1];
const scrollTo = (query.match(/(?:^|&)scrollTo=([^&]*)/) || [])[1];
const q = query
  .replace(/(^|&)(scroll|hash|scrollTo)=[^&]*/g, '')
  .replace(/^&/, '')
  .replace(/&&/g, '&');
const url = `http://127.0.0.1:${port}/tools/shot.html?w=${w}&h=${h}&q=${encodeURIComponent(q)}${scroll ? `&scroll=${scroll}` : ''}${hash ? `&hash=${encodeURIComponent(hash)}` : ''}${scrollTo ? `&scrollTo=${encodeURIComponent(scrollTo)}` : ''}`;

await new Promise((resolve) => {
  const chrome = spawn(
    'google-chrome',
    ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', `--window-size=${w},${h}`, '--virtual-time-budget=25000', `--screenshot=${out}`, url],
    { stdio: 'ignore' }
  );
  chrome.on('close', resolve);
});
server.close();
console.log(`wrote ${out} at ${w}x${h}`);
