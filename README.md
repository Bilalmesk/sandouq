# SANDOUQ — صندوق

A box-pushing puzzle game for the browser. Push every crate onto its mark. You
can push a box, never pull one, and a box against a corner is stuck for good.

- **328 levels**, each one solved by a solver before it shipped, ordered by how
  many pushes the solver needs.
- **English and Arabic**, with a real right-to-left layout rather than a
  translated skin.
- The board always fits the space left on screen: one scale for both axes, cells
  shrink as the level grows, and the board is sized to what is actually drawn so
  ragged levels do not waste columns. `tests/fit.html` checks every level at 360
  and 430 wide - board inside the viewport, nothing clipped, no sideways scroll.
- A push preview: every direction where a press would actually move a box gets a
  thin outline on that box and a faint tint on the cell it would land in, always
  on, recomputed only when the board changes.
- Undo, restart, move and push counters, a timer, a par for every level, star
  ratings and per-level bests kept in the browser.
- A daily puzzle that aims at a difficulty matching how many levels you have
  solved, so it is reachable on day one and moves as you improve.
- Deep links to any level, keyboard, swipe and on-screen pad.
- A leaderboard per level with a replay of every entry.

No framework, no build step, no runtime dependencies: `index.html`, one
stylesheet, a handful of ES modules and a generated level file.

## Play

Open `index.html` through any static server (`python3 -m http.server`), because
ES modules do not load from `file://`.

A new player lands in First Steps, the generated pack graded from par 3 upward,
rather than in Microban, whose levels are ordered by idea rather than difficulty.
Microban is still there as the author's collection.

Arrow keys or WASD move, `Z` undoes, `R` restarts, `N` goes to the next level,
`H` asks for a hint, `Esc` closes a panel. On a phone, swipe on the board or use
the pad under it.

## Levels

| Collection | Levels | Source |
| --- | --- | --- |
| Microban | 138 | David W. Skinner's set, redistributed with credit |
| First Steps | 50 | generated, par 3-6 |
| Steady Hands | 50 | generated, par 7-11 |
| Tricky Turns | 50 | generated, par 12-17 |
| Deep Cuts | 40 | generated, par 18-31 |

**328 shipped.** Mastery (par 32+) is not shipped: the generator has not landed a
single level in that band yet, so the pack is empty rather than padded. Details
of how the bands were reached, because the numbers are the honest part:

- Levels are built backwards from a solved position and the reverse walk is a
  guaranteed solution, so nothing is shipped unless the solver then solves it and
  reports the same push count that is stored as par.
- Random walks in open rooms top out at par 16. That is a property of the
  construction, not of the search budget: adding time only produced more levels
  under the band, never above it.
- What did work was the room shape. Open rooms let a box be routed straight to
  its mark; rooms two cells wide joined by two-wide doorways force the routing to
  go the long way, and par 18-31 became reachable. One-cell mazes were tried
  first and failed: in a one-cell corridor almost every cell is statically dead
  for a box, so the walk cannot place boxes at all.
- Mastery needs the same treatment at a larger size. It is unfinished work, not
  a claim.

Microban has 155 levels in the author's file; 17 are not shipped because this
project's verifier could not confirm them inside its search budget (the large
many-box ones). Shipping a level that might not be finishable is worse than
shipping fewer, so they are out rather than unchecked. `tools/microban.txt` keeps
the source file as downloaded.

Generated levels are built backwards: start from a solved position, pull boxes
off their goals, and the reverse of that walk is a guaranteed solution. Each
candidate is then run through the push-optimal solver; only levels whose optimal
push count lands in the pack's band are kept, and that push count becomes the
level's par. Packs are sorted by par, so the numbers climb as you go.

David W. Skinner's terms: his sets "may be freely distributed provided they
remain properly credited". Credit is kept here and in the game's About panel.

## Numbering

The interface counts inside a pack: First Steps runs 1 to 50, Deep Cuts runs 1
to 40, and the HUD reads "Deep Cuts · 1 of 40". The pack order shown in the
picker puts the graded ramp first and Microban last.

Underneath, every level keeps a fixed absolute id, and that id is the only key
used for stored bests, first-solver records, `#/play/<id>` links and anything
posted to the scores repo. Relabelling is display only: `tests/renumber.html`
solves a level, reads the stored record, reloads, and checks the record still
resolves to the same absolute id with the same time and pushes.

## Checks

```
node tools/verify.js              # every level: solve, replay the solution, compare par
node tools/verify.js --sample 40  # quick pass
```

The browser check page is `tests/units.html`; it exercises the engine rules,
parses every level, and re-solves a sample. `tests/render.html` walks every shipped level and asserts the player is drawn,
once, on its start cell and not covered by anything - all levels, not a sample.
`tests/next-level.html` presses the real Next button to catch the same class of
bug on navigation. `tests/play.html?levels=289,320,328`
plays real levels through the real interface and checks the win card, the
counters and the star rating, which is the check that catches an interface bug a
solver can never see. `tools/gen.js` rebuilds
`js/levels.js` from `tools/microban.txt` plus generated packs (it caches each
pack under `tools/.cache/`, so a rerun continues rather than restarting).

## Leaderboard

Two boards, same shape.

**On this device** needs no network and no account. Every solve records a time,
moves and pushes under the current player name; the name can be changed in the
panel, so a second person on the same browser makes a real second entry. Each
level shows the best time, who got there first, and where the current player
stands: rank out of the field, plus a percentile once there are eight players
and rank alone below that. `tests/compare.html` proves it survives a reload.

**Everyone** is the GitHub board described below. When sign-in is wired, the
local records are what gets posted, so nothing is retyped.


Scores live in a second repo, `Bilalmesk/sandouq-scores`, one issue per entry
labelled `score`, read through the public GitHub API. Each entry carries the
level, the full move list and the reported time.

The page replays every entry against the level before showing it. Anything that
does not end with the level solved is dropped, and the moves and pushes shown
are the ones the replay produced, not the ones the entry claimed. Ranking can be
switched between time and pushes; pushes are the number that cannot lie, because
they are recomputed here.

A time is the one number a static page cannot check: a move list carries no
timing. Times are therefore labelled *reported* everywhere they appear.

Posting an entry needs a GitHub token with `issues: write` on the scores repo.
Sign-in with GitHub's device flow needs a relay, because github.com's OAuth
endpoints send no CORS headers and a static page cannot call them; set
`GITHUB_CLIENT_ID` and `DEVICE_PROXY` in `js/config.js` to the values from that
relay. With both empty, the leaderboard still reads and ranks scores and says
sign-in is unavailable instead of breaking.

## Deploy (GitHub Pages)

Everything is static and sits at the repo root, so Pages needs no build:

1. Push this directory to a new repo, `Bilalmesk/sandouq`.
2. Settings → Pages → Source: *Deploy from a branch* → branch `main`, folder `/ (root)`.
3. The game is at `https://bilalmesk.github.io/sandouq/`.
4. For scores, create `Bilalmesk/sandouq-scores` and enable Issues.

`.nojekyll` is present so Pages serves the files untouched.

## Licence

MIT for the code (see `LICENSE`). Microban levels remain David W. Skinner's,
used with credit under his terms.
