# SANDOUQ — صندوق

A box-pushing puzzle game for the browser. Push every crate onto its mark. You
can push a box, never pull one, and a box against a corner is stuck for good.

- **540 levels**, each one solved by a solver before it shipped, ordered by how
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

A new player lands in Warm Up, the first of seven packs that climb from a single
push to a twenty-nine push level. Every level in the game is generated here;
there is no third-party collection in it.

Arrow keys or WASD move, `Z` undoes, `R` restarts, `N` goes to the next level,
`H` asks for a hint, `Esc` closes a panel. On a phone, swipe on the board or use
the pad under it.

## Levels

540 levels, in twelve packs that climb:

| Pack | Levels | Par (fewest pushes) |
| --- | --- | --- |
| Warm Up | 30 | 1-3 |
| Getting Going | 55 | 4-6 |
| Thinking | 55 | 7-9 |
| Sharper | 55 | 10-13 |
| Tricky Turns | 55 | 14-17 |
| Deep Cuts | 35 | 18-22 |
| Steep | 35 | 25-29 |
| Summit | 25 | 30-36 |
| Knots | 60 | 12-24 |
| Iron | 45 | 15-19 |
| Undertow | 45 | 20-24 |
| Bedrock | 45 | 25-30 |

Difficulty rises with the level number and never goes backwards: the first four
levels are a single push, and the median par steps up in every pack - 2, 4, 7,
11, 14, 19, 26, 32. Within a pack the levels are sorted by par, so the climb is
smooth rather than a flat run followed by a jump. The picker prints each pack's
par band next to its progress, so the ramp is visible before you start.

The first eight packs are generated here. The last four - **Knots**, **Iron**,
**Undertow**, **Bedrock** - are 195 levels from the Boxoban dataset (DeepMind,
Apache 2.0 - see `LICENSES/boxoban.txt`), picked because they are hard rather
than long and re-solved here so par is ours. Every one of them is 10x10, which
keeps the cells at 32px on a 360 phone, and `node tools/verify-hard.js` re-proves
the whole set: par from our solver, and no level solvable when a box may only
move closer to a goal.

Difficulty is measured, not assumed. A level *needs a detour* when the solver,
restricted so a box may only ever move closer to a goal, cannot solve it: the
player has to take a box away from its mark and bring it back, which is the
ordering problem that makes a room hard. Push count cannot see this - a 36-push
room can be a long walk and a 12-push room can be a needle. The share of levels
needing a detour rises with the packs (Warm Up about 10%, Summit 92%), and Knots
is 100% by construction: a level that can be solved without ever moving a box
away is not admitted to it.

**Every generated level is original.** They are built by `tools/gen.js`: start from a
solved position, pull the boxes off their marks, and the reverse of that walk is
a guaranteed solution. Each candidate is then run through the push-optimal solver
in `js/solver.js`; only levels whose optimal push count lands in the pack's band
are kept, and that count becomes the level's par. Nothing ships unless the solver
solved it.

Provenance, stated plainly because it changed twice: the first version shipped
David W. Skinner's Microban collection (138 levels), which is freely
redistributable with credit. It has been removed, because it is the collection
the game this one was pointed at uses and the ask was for levels of our own.

The hand-made sets that would have been the obvious upgrade - Thinking Rabbit's
original 1982 levels, Yoshio Murase's hand-made and generated collections - are
copyrighted, with no grant to redistribute them, so none of them is used. The one
hard collection whose licence does permit shipping it is Boxoban, which is
generated rather than hand-made; that is why Knots is a dataset and not a
famous set. Microban is the same collection the game this one
was pointed at uses, and the ask was for levels of our own rather than a copy of
theirs, so the pack is gone and nothing third-party ships. The generator, not a
level library, is now the only source.

The solver in `js/solver.js` searches with a lower bound on the pushes a position
still needs, so the first solution it reaches is still push-optimal and long
levels are provable. Before that it walked states breadth-first, which needed
every shorter solution first and stopped the generator at par 22; the same solver
reproduces all 205 pars of the previous set in 0.4 seconds.

The hardest shipped level is par 36. Nothing landed at par 23, 24 or 35, so the
ladder has two steps rather than a continuous run; par is a property of the room
the generator happened to draw, and a room that forces thirty-five pushes is
rarer than one that forces thirty-four. Longer levels come from room shape -
three-wide rooms on a lattice, where a box can be turned inside a room instead of
being stuck in a one-cell corridor. Summit took about one accepted level per
fifty rooms once the search had warmed up, and every one of them is proved
push-optimal before it is written.

## Checks## Checks

```
node tools/verify.js              # every level: solve, replay the solution, compare par
node tools/verify.js --sample 40  # quick pass
```

The browser check page is `tests/units.html`; it exercises the engine rules,
parses every level, and re-solves a sample. `tests/render.html` walks every shipped level and asserts the player is drawn,
once, on its start cell and not covered by anything - all levels, not a sample -
and then opens twenty-four of them from a link (`index.html?level=N`) in a fresh
frame and asserts the same thing, because the link is a second way into a level
and a check that only drove the in-page route could not see a bug that lived on
the other one. Breaking the link route on purpose makes twenty of those fail.
`tests/next-level.html` presses the real Next button to catch the same class of
bug on navigation. `tests/play.html?levels=1,90,305`
plays real levels through the real interface and checks the win card, the
counters and the star rating, which is the check that catches an interface bug a
solver can never see. `tools/gen.js` rebuilds
`js/levels.js` from the generated packs (it caches each pack under
`tools/.cache/`, so a rerun continues rather than restarting).

## Leaderboard

Two boards, same shape.

**On this device** needs no network and no account. A player is this browser: a
random id is made on the first visit, with no prompt and no modal, and kept in
local storage. Every solve records a time, moves and pushes under that id, and a
returning browser keeps its id, its records and the level it was on. The name is
optional and can be changed in the panel; anyone on the same browser shares the
same player, and clearing site data starts a new one. Each level shows the best
time, who got there first, and where the current player stands: rank out of the
field, plus a percentile once there are eight players and rank alone below that.
`tests/compare.html` proves it survives a reload and `tests/guest.html` proves
the id is made, kept and replaced correctly.

**Everyone** reads entries that have been published to the scores repo. It is
read-only: there is no sign-in, no token field and no way to post from the page.
Every entry it does read carries its move list, and the page replays it against
the level before showing it, so the moves and pushes on that board are the ones
the replay produced rather than the ones an entry claimed. Ranking can be
switched between time and pushes.

Scores live in a second repo, `Bilalmesk/sandouq-scores`, one issue per entry
labelled `score`, read through the public GitHub API with no credentials.

A time is the one number a static page cannot check: a move list carries no
timing. Times are therefore labelled *reported* everywhere they appear.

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
