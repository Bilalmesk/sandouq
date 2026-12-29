// fatal.js — the page a player gets when the level file does not hold together.
//
// It is deliberately plain and deliberately final: no board, no picker, no way
// to play a shorter game than the file claims. The alternative, carrying on with
// whatever parsed, is the failure that leaves no trace - the picker says 64 and
// the file holds 63, and the only person who could notice is someone counting.

export function refuse(problems, doc = document) {
  const list = (problems || []).slice(0, 8);
  const wrap = doc.createElement('div');
  wrap.setAttribute('id', 'fatal');
  wrap.setAttribute(
    'style',
    'position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;' +
      'padding:24px;background:#faf6ef;color:#241f1a;font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;'
  );
  const card = doc.createElement('div');
  card.setAttribute('style', 'max-width:520px;border:1px solid #d9cfbe;border-radius:14px;padding:20px 22px;background:#fff;');
  const title = doc.createElement('h1');
  title.setAttribute('style', 'margin:0 0 10px;font-size:18px;');
  title.textContent = 'The level data did not load';
  const lead = doc.createElement('p');
  lead.setAttribute('style', 'margin:0 0 12px;');
  lead.textContent =
    'This page refuses to start rather than play a shorter game than the level file declares. Nothing has been lost on your device.';
  const ul = doc.createElement('ul');
  ul.setAttribute('style', 'margin:0;padding-left:20px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;');
  for (const p of list) {
    const li = doc.createElement('li');
    li.textContent = p;
    ul.appendChild(li);
  }
  card.appendChild(title);
  card.appendChild(lead);
  card.appendChild(ul);
  wrap.appendChild(card);
  doc.body.appendChild(wrap);
  // Nothing else in the page should keep running off a file we do not trust.
  if (doc.defaultView) doc.defaultView.__sandouqRefused = list;
  throw new Error(`level data refused: ${list.join(' | ')}`);
}
