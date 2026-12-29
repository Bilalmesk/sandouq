# Reaching the top band without playing 540 rooms

**Status: nothing here is implemented.** Both routes below change what a player
can do, so they are the user's decision, not a builder's. Written down so the
argument is not lost and so it can be put to him once he has played the current
build.

## The problem

Master is behind the 540 rooms above it. The player best placed to judge whether
a par 52 room is good is the least likely to play 540 rooms to find out, so the
band's only audience is someone who has already finished the game. That includes
the person who would decide whether to build more rooms like it.

## The cheapest answer, and it works today: hand them a link

`?level=N` opens any room in the game, including every room in Master, whatever
the picker says. A strong player who wants to judge the band does not need a new
rule, a new state or a new screen: they need one line in a message with a link in
it, and the room plays normally, records a best time, and can be posted to the
board.

It costs nothing to build because it is already built, and nothing to explain in
the picker because nothing in the picker changes.

What it does not do: it only reaches someone who was handed the link, it is not
discoverable inside the game, and it does not show the band to a player who is
curious but does not know to ask.

## Second-best: one preview room in a locked pack

This is the in-game version, and it is second-best only because it costs more
than a link: it changes the rule the picker prints.

### The change

A locked pack shows its first room as an open cell, marked as a taste ("try
one"), and every other cell stays locked. Playing it does not unlock the pack;
finishing the pack before it still does. One room, not a shortcut.

### What it costs

- The picker's rule stops being absolute. "Finish Bedrock to open this pack"
  becomes true of the pack and not of one room, and that exception has to be
  legible on the screen or the rule stops meaning anything.
- A player can solve a room whose pack is shut, so the picker will show a solved
  cell inside a locked block. The lock has to read as "the rest of this is
  earned" rather than as a bug.
- One more state to cover in the lock, renumber and panel checks.

### The argument for it

The band exists to be played. A taste costs the ladder one cell and buys the
band its only honest review before someone has played the whole game, and unlike
a link it is discoverable by a player who did not know to ask.

## The ordering

A link first: it answers the reachability question today, at the cost of one
message. The preview room second: same question, answered inside the game, at the
cost of a rule that is no longer absolute.
