"use strict";
const assert = require("node:assert/strict");
const { findTeam, weekStrength, replayLineup, averageAllPlay } = require("../js/performance.js");

const teams = [
  { roster_id: 1, points: 102, matchup_id: 1, starters: ["a", "b"] },
  { roster_id: 2, points: 110, matchup_id: 1, starters: ["x", "y"] },
  { roster_id: 3, points: 102, matchup_id: 2, starters: ["z", "s"] },
  { roster_id: 4, points: 90, matchup_id: 2, starters: ["w", "v"] },
];
const strength = weekStrength(teams, "1", 4);
assert.deepEqual(strength, { points: 102, rank: 2, teams: 4, wins: 1, ties: 1, losses: 1,
  medianDelta: 0, topGap: 8, opponentPoints: 110 });
assert.equal(averageAllPlay([strength]), 0.5);
assert.equal(weekStrength(teams.slice(1), "1", 4), null);
assert.equal(weekStrength([teams[0], teams[1], teams[2], teams[2]], "1", 4), null);
assert.equal(weekStrength([{ ...teams[0], points: null }, ...teams.slice(1)], "1", 4), null);
const league = {
  users: [{ user_id: "u1", metadata: { team_name: "Example Team" } }, { user_id: "u2", display_name: "Other" }],
  rosters: [{ roster_id: 1, owner_id: "u1" }, { roster_id: 2, owner_id: "u2" }],
};
assert.equal(findTeam(league, " example team "), "1");
assert.equal(findTeam({ ...league, rosters: [...league.rosters, { roster_id: 3, co_owners: ["u1"] }] }, "Example Team"), null);
const input = {
  slots: ["RB", "FLEX"], roster: { players: ["a", "b", "c", "d", "e", "c"], reserve: ["d"], taxi: ["e"] },
  players: { a: { fantasy_positions: ["RB"] }, b: { fantasy_positions: ["WR"], injury_status: "Questionable" },
    c: { fantasy_positions: ["WR"] }, d: { fantasy_positions: ["RB"] }, e: { fantasy_positions: ["RB"] } },
  projections: { a: { s: { y: 20 } }, b: { s: { y: 19 } }, c: { s: { y: 18 } },
    d: { s: { y: 55 } }, e: { s: { y: 60 } } }, scoring: { y: 1 },
  finalRow: { starters: ["a", "b"], players: ["a", "b", "c"], players_points: { a: 15, b: 5, c: 21 }, points: 22 },
  snapshotAt: "2026-12-09T10:00:00Z", projectionAt: "2026-12-10T10:00:00Z",
  committedAt: "2026-12-10T11:00:00Z", kickoffAt: "2026-12-11T01:15:00Z",
};
const replay = replayLineup(input);
assert.deepEqual(replay.frontOffice, { lineup: ["a", "c"], delta: 16, points: 38 });
assert.deepEqual(replay.baseline, { lineup: ["a", "b"], delta: 0, points: 22 });
for (const field of ["snapshotAt", "projectionAt", "committedAt"]) {
  assert.equal(replayLineup({ ...input, [field]: input.kickoffAt }).status, "unscored");
}
assert.equal(replayLineup({ ...input, slots: ["UNKNOWN", "FLEX"] }).status, "unscored");
assert.equal(replayLineup({ ...input, finalRow: { ...input.finalRow, starters: ["a", "a"] } }).status, "unscored");
assert.equal(replayLineup({ ...input, finalRow: { ...input.finalRow, players: ["a", "b"] } }).frontOffice.delta, null);
assert.equal(replayLineup({ ...input, finalRow: { ...input.finalRow,
  players_points: { a: 15, b: 5 } } }).frontOffice.delta, null);
assert.equal(replayLineup({ ...input, finalRow: { ...input.finalRow,
  players_points: { a: 15, b: 5, c: 0 } } }).frontOffice.delta, -5);
console.log("All scorecard tests passed");
