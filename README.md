# SANDOUQ — صندوق

A box-pushing puzzle game for the browser. Push every crate onto its mark. You
can push a box, never pull one, and a box against a corner is stuck for good.

- **288 levels**, each one solved by a solver before it shipped, ordered by how
  many pushes the solver needs.
- **English and Arabic**, with a real right-to-left layout rather than a
  translated skin.
- Undo, restart, move and push counters, a timer, a par for every level, star
  ratings and per-level bests kept in the browser.
- A daily puzzle, deep links to any level, keyboard, swipe and on-screen pad.
- A leaderboard per level with a replay of every entry.

No framework, no build step, no runtime dependencies: `index.html`, one
stylesheet, a handful of ES modules and a generated level file.

## Play

Open `index.html` through any static server (`python3 -m http.server`), because
ES modules do not load from `file://`.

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

**288 shipped.** Two harder packs, Deep Cuts (par 18-24) and Mastery (par 25+),
are not shipped yet: with the generator's current search budget no candidate
landed in those bands, so they are empty rather than padded with easy levels
wearing a hard label. The bands are reachable in principle (a level's optimal
push count can never exceed the number of pulls in the walk that built it), the
generator is instrumented to try for them, and `tools/gen.js` resumes from
`tools/.cache/` when it is given a longer run. Microban has 155 levels in the author's file; 17 of them are
not shipped because this project's verifier could not confirm them inside its
search budget (they are the large many-box ones). Shipping a level that might
not be finishable is worse than shipping fewer, so they are out rather than
unchecked. `tools/microban.txt` keeps the source file as downloaded.

Generated levels are built backwards: start from a solved position, pull boxes
off their goals, and the reverse of that walk is a guaranteed solution. Each
candidate is then run through the push-optimal solver; only levels whose optimal
push count lands in the pack's band are kept, and that push count becomes the
level's par. Packs are sorted by par, so the numbers climb as you go.

David W. Skinner's terms: his sets "may be freely distributed provided they
remain properly credited". Credit is kept here and in the game's About panel.

## Checks

```
node tools/verify.js              # every level: solve, replay the solution, compare par
node tools/verify.js --sample 40  # quick pass
```

The browser check page is `tests/units.html`; it exercises the engine rules,
parses every level, and re-solves a sample. `tools/gen.js` rebuilds
`js/levels.js` from `tools/microban.txt` plus generated packs (it caches each
pack under `tools/.cache/`, so a rerun continues rather than restarting).

## Leaderboard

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
