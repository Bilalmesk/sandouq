# Proposal: one preview room in a locked pack

**Status: proposed, not implemented.** It changes the rule the picker prints, so
it is the user's decision, not a builder's. Written down so the argument is not
lost and so it can be put to him once he has played the current build.

## The problem

Master is behind the 540 rooms above it. The player best placed to judge whether
a par 52 room is good is the least likely to play 540 rooms to find out, so the
band's only audience is someone who has already finished the game. That includes
the person who would decide whether to build more rooms like it.

## The change

A locked pack shows its first room as an open cell, marked as a taste ("try
one"), and every other cell stays locked. Playing it does not unlock the pack;
finishing the pack before it still does. One room, not a shortcut.

## What it costs

- The picker's rule stops being absolute. "Finish Bedrock to open this pack"
  becomes true of the pack and not of one room, and that exception has to be
  legible on the screen or the rule stops meaning anything.
- A player can solve a room whose pack is shut, so the picker will show a solved
  cell inside a locked block. The lock has to read as "the rest of this is
  earned" rather than as a bug.
- One more state to cover in the lock, renumber and panel checks.

## The argument for it

The band exists to be played. A taste costs the ladder one cell and buys the
band its only honest review before someone has played the whole game.

## If this is too much

Do nothing and rely on deep links: `?level=N` opens any level, including Master,
so a strong player can be handed a link. That needs no change and no new rule,
and it shows the band to nobody who does not already have the link.
