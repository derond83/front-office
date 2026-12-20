# NBA Lock-In catch-up board

The matchup score is the score posted by Sleeper, not our estimated finish or the
sum of recorded locks. Front Office only reads Sleeper. On the Lineup grid, tap the exact finished score you already locked in Sleeper.
Tap a recorded score again to undo only the Front Office record. Even if the player has played again, the saved game ID
selects the original box score for the current league, week and slot. Later posted points do not invalidate the record. Only the selected game
can update those points. The entry records the user's confirmation; the
public API does not verify individual locks.

Green **Lock if open** and amber **Hold** are recommendations, not a Sleeper
confirmation. Only the previously started finished game still credited before
the next tipoff qualifies for a new lock; the grid shows historical scores for
bookkeeping. Clicking a score never submits a new lock to Sleeper. A past lock
may be recorded only for an identified current starter and a completed game.
Editing a score recomputes Today immediately, including in another open tab on
the same browser. Roster moves list which player to bench only if a replacement
has an identified starting slot. The public feed does not establish historical
lineup-at-tipoff or expose an explicit lock flag.

## Comparing Lock and Hold

- Replay paired player outcomes on the actual remaining schedule, with
  user-recorded locks fixed (opponent projections may use inferred locks). One scoring game per slot; every
  future start must fit an open position. Closing a slot removes its player too.
- Compare the current slot and genuinely empty eligible alternatives. Compare
  forecast matchup wins first (if the goal is wins), then expected weekly points.
  In near ties preserve wider eligibility. Do not assume chained swaps.
- If a proposed lock would cost expected team points, replay with remaining
  bench options removed from both futures. When the bench changes that cost,
  protect the points-based break-even even with a configured cushion. Name a
  specific player only if removing that player individually changes the result.
  This credits future playable games, not points scored from the bench.
- Show estimated next-game thresholds only where the simulated player obtained
  a legal start, comparing the same trials in both futures. These forecasts
  are conditional and recomputed after new box scores or locks, not commitments.

Validation includes an exact one-slot 70 × 95% expectation, a past 100-point
bench score that cannot count, a spare-slot control, several competing
positions, a recorded historical lock with a conflicting running score, and recording a score without writing to Sleeper. The simulation is a finite-sample
planning aid; no improvement in real head-to-head wins is claimed.
