# NBA Lock-In catch-up board

The matchup score is the score posted by Sleeper, not our estimated finish or the
sum of recorded locks. Front Office only reads Sleeper. Use **Record a past lock
from Sleeper** on Lineup after making the actual lock there: choose the player
and exact finished game. Even if the player has played again, the saved game ID
selects the original box score for the current league, week and slot. If that
conflicts with Sleeper's posted points, show both and ask the user to verify.
The entry is a user assertion, not confirmation that Sleeper accepted a lock.

A new lock is different: the app only offers a preview for a finished starter
score matching Sleeper's posted slot and before the next tipoff. Preview is
temporary, does not change the matchup or decision log, and recalculates the
remaining open slots. Older games and past bench games may appear in history
but are not newly lockable. A past lock may be recorded only for an identified
current starter and a real, completed game. The public feed does not establish
historical lineup-at-tipoff or expose an explicit lock flag.

## Comparing Lock and Hold

- Replay paired player outcomes on the actual remaining schedule, with
  previously recorded/inferred locks fixed. One scoring game per slot; every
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
positions, a recorded historical lock with a conflicting running score, and a
preview that cannot write to Sleeper. The simulation is a finite-sample
planning aid; no improvement in real head-to-head wins is claimed.
