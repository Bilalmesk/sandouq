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

205 levels, in six packs that climb:

| Pack | Levels | Par (fewest pushes) |
| --- | --- | --- |
| Warm Up | 30 | 1-3 |
| Getting Going | 40 | 4-6 |
| Thinking | 40 | 7-9 |
| Sharper | 40 | 10-13 |
| Tricky Turns | 40 | 14-17 |
| Deep Cuts | 15 | 18-22 |

Difficulty rises with the level number and never goes backwards: the first four
levels are a single push, the next pack adds a box, and the bands step up every
forty levels. Within a pack the levels are sorted by par, so the climb is smooth
rather than a flat run followed by a jump.

**Every level is original.** They are built by `tools/gen.js`: start from a
solved position, pull the boxes off their marks, and the reverse of that walk is
a guaranteed solution. Each candidate is then run through the push-optimal solver
in `js/solver.js`; only levels whose optimal push count lands in the pack's band
are kept, and that count becomes the level's par. Nothing ships unless the solver
solved it.

Provenance, stated plainly because it changed: the first version shipped David W.
Skinner's Microban collection (138 levels), which is freely redistributable with
credit. It has been removed. Microban is the same collection the game this one
was pointed at uses, and the ask was for levels of our own rather than a copy of
theirs, so the pack is gone and nothing third-party ships. The generator, not a
level library, is now the only source.

Mastery (par 23+) is not shipped: the generator could not land a level in that
band inside a run. The hardest shipped level is par 22. Reaching higher needs the
same thing that took Deep Cuts from zero to fifteen - a room shape that forces
long routing - rather than more search time.

## Checks## Checks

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
