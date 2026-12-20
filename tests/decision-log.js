"use strict";

const assert = require("node:assert/strict");
const { KEY, snapshot, journal } = require("../js/decision-log");
const { evaluate, gradeLock } = require("../js/decision-replay");

const now = Date.parse("2026-12-20T02:00:00Z");
const props = { league: "1", roster: "2", season: 2026, week: 7, version: "build", checkedAt: now - 1000 };
const nba = { ...props, sport: "nba", decisions: [{ pid: "p", game: "g1", nextGame: "g2",
  slot: 1, points: 31, target: 33, isolated: true, app: "hold", baseline: "lock" }] };
assert.equal(snapshot({ ...nba, checkedAt: now - 60000 }, now), null);
assert.equal(snapshot({ ...nba, expiresAt: now }, now), null);
assert.equal(snapshot({ ...nba, checkedAt: now + 1 }, now), null);

const store = new Map();
const db = journal({ getItem: k => store.get(k), setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) });
assert.equal(store.size, 0, "initialization never writes");
assert.doesNotMatch(KEY, /^dh\./, "key outside worker sync namespace");
assert.equal(db.add(nba, now), "saved");
assert.equal(db.add({ ...nba, decisions: [{ ...nba.decisions[0], app: "lock" }] }, now + 2), "duplicate");
assert.equal(db.read()[0].decisions[0].app, "hold");
const row = db.read()[0];
const future = { ...props, pid: "p", game: "g2", startedAt: "2026-12-20T20:00:00Z", endedAt: "2026-12-20T22:30:00Z", final: true, points: 39 };
assert.deepEqual(gradeLock(row, row.decisions[0], [future]), { appPoints: 39, baselinePoints: 31, changed: true });
assert.equal(gradeLock(row, { ...row.decisions[0], isolated: false }, [future]), null);
assert.equal(gradeLock({ ...row, recordedAt: future.startedAt }, row.decisions[0], [future]), null);
assert.equal(gradeLock(row, row.decisions[0], [future, future]), null);
assert.equal(gradeLock(row, row.decisions[0], [{ ...future, final: false }]), null);

const nfl = { ...props, sport: "nfl", slots: ["QB", "WR"], set: ["q", "a"], app: ["q", "b"], baseline: ["q", "a"], projectedGain: 6 };
assert.equal(db.add(nfl, now), "saved");
const week = { ...props, final: true, endedAt: "2026-12-22T04:00:00Z", starters: ["q", "a"],
  rosterPlayers: ["q", "a", "b"], playerPoints: { q: 20, a: 8, b: 14 }, points: 28, opponentPoints: 30 };
const summary = evaluate([...db.read(), ...db.read()], { nba: [future], nfl: [week] });
assert.deepEqual(summary.nba, { captured: 1, scored: 1, disagreement: 1, netPointsVsBaseline: 8 });
assert.equal(summary.nfl.scoredWeeks, 1);
assert.equal(summary.nfl.app.W, 1);
assert.equal(summary.nfl.actual.L, 1);
assert.equal(summary.nfl.baseline.L, 1);
assert.equal(evaluate(db.read(), { nfl: [{ ...week, rosterPlayers: ["q", "a"] }] }).nfl.scoredWeeks, 0);
db.clear();
assert.deepEqual(db.read(), []);
console.log("Private decision log and conservative replay tests passed");
