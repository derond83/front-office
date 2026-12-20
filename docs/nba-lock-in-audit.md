# NBA Lock-In: what is known and what is modeled

## Sleeper rules and public data

- One game per player counts for the week. A game must have started with the player in your fantasy starting lineup; bench and pre-acquisition games are ineligible. After a game ends you can bank it until the next actual tip, including when a postponement changes which game comes next. A locked slot cannot move and the decision cannot be undone in Sleeper. An unlocked player who remains in the lineup gets the team's final game for the week, including a DNP zero. Merely passing does not remove a current posted score.
- [Official Lock-In rules](https://support.sleeper.com/en/articles/6522833-lock-in-mode-details) and [postponement rules](https://support.sleeper.com/en/articles/4801525-postponed-games-in-fantasy-basketball).
- The public league matchup has starters, their points, and matchup totals. It has no explicit lock flag or lineup-at-tipoff history. Schedule and game boxes are separate feeds and may not update together. We infer a lock only where a unique earlier completed game is still credited after a different later completed game; a current posted score is not proof. Manual marks are not Sleeper actions. Don't fabricate a lock status, cutoff, or game's eligibility during a feed outage or ambiguity.

## Audit and regression fixtures

1. **Simulated lineup coherence.** On a two-slot G/F slate, a 60-point dual-position player formerly occupied the guard slot ahead of a 50-point guard, leaving a 10-point forward in the plan's projection. The displayed lineup already paired the right players. The simulation now matches eligible lineups with a reassignment pass; in the deterministic fixture the projected average went from about 66.5 to 104.6, vs an analytic 104.5 with the model's 95% availability.
2. **Joint locks.** An occupied G and UTIL could each be told to move through the other slot before locking; the second instruction then referred to a slot that was no longer open. Recommend an eligible move only into an empty slot, and re-evaluate later lock calls accounting for the locks already in the plan.
3. **Hold versus bench.** A passed-on score can still count if no one replaces it and the player has no later game. Keep that fallback separate from the ability to lock it later. Do not simulate locking a score after its owner is displaced to the bench.

These are correctness checks, not measured W/L improvements. Remaining work: separately verify live tips/postponements and lineup history where feasible; model injury/return scenarios and opponents more accurately; compare opt-in, timestamped decisions with a frozen simple rule using completed outcomes before claiming the recommendations improve wins. Keep NBA probabilities labeled as estimates, not results.
