"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Lineup = require("../js/lineup");
const LockIn = require("../js/lockin");
const NFL = require("../nfl/analysis");

const fits = (id, slot) => id.startsWith(slot) || slot === "UTIL";
const scores = { QB_fixed: 12, QB_bench: 18, WR_set: 15, WR_bench: 27, WR_played: 80 };
const mine = { active: Object.keys(scores), starters: ["QB_fixed", "WR_set"] };
const input = { slots: ["QB", "WR"], mine, fits, pts: id => scores[id], spread: () => 1 };
const locked = Lineup.matchup({ ...input, canMove: id => !["QB_fixed", "WR_played"].includes(id) });
assert.deepEqual(locked.me.best, ["QB_fixed", "WR_bench"], "cannot replace a kicked-off starter or insert a kicked-off bench player");
assert.equal(locked.me.bestTotal - locked.me.currentTotal, 12);
assert.deepEqual(locked.changes, [{ start: "WR_bench", slot: "WR", index: 1, sit: "WR_set" }]);
const open = Lineup.matchup({ ...input, canMove: id => id !== "WR_played" });
assert.deepEqual(open.changes.map(c => [c.start, c.sit]), [["QB_bench", "QB_fixed"], ["WR_bench", "WR_set"]]);

const event = (teams, state = "pre") => ({ week: { number: 15 }, season: { year: 2026, type: 2 },
  date: "2026-12-19T21:00:00Z", status: { type: { state, completed: state === "post" } },
  competitions: [{ competitors: teams.map(abbreviation => ({ team: { abbreviation } })) }] });
const schedule = Lineup.nflSchedule({ events: [event(["WSH", "LAR"], "post"), event(["JAX", "KC"])] }, 2026, 15);
assert.ok(schedule.get("WAS").final);
assert.ok(schedule.get(Lineup.teamCode("LA")).started);
assert.ok(!schedule.get(Lineup.teamCode("JAC")).started);
assert.equal(Lineup.nflSchedule({ events: [event(["WSH", "KC"])] }, 2026, 16), null);
assert.equal(Lineup.nflSchedule({ events: [event(["WSH", "KC"]), event(["WAS", "JAX"])] }, 2026, 15), null);

const done = { date: "2026-12-18", state: "done", pts: 60 };
const upcoming = { date: "2026-12-19", state: "upcoming", proj: 10 };
const lockInput = { slots: ["UTIL"], fits, today: upcoming.date, locks: {}, players: {
  A: { slot: 0, hist: [10, 10, 10, 10], games: [upcoming] },
  B: { slot: null, hist: [60, 60, 60, 60], games: [{ ...done, lineupEligible: true }] }
}};
const plan = LockIn.plan(lockInput);
assert.ok(plan.projected.total > 8 && plan.projected.total <= 10, "completed bench scores never enter future simulations");
assert.equal(plan.decisions.length, 0);
const unproven = LockIn.plan({ ...lockInput, players: { A: { slot: 0, games: [done] } } });
assert.equal(unproven.projected.total, 0);
assert.equal(unproven.decisions.length, 0);
assert.equal(LockIn.creditedGame([done], 0), null);
assert.equal(LockIn.creditedGame([done], 60), done);
assert.equal(LockIn.creditedGame([done, { state: "live" }], 60), null);
const injured = LockIn.plan({ ...lockInput, players: { A: { slot: 0, injury: "IR", hist: [40, 40, 40, 40],
  games: [{ ...upcoming, proj: 40 }, { ...upcoming, date: "2026-12-20", proj: 40 }] } } });
assert.deepEqual(injured.info.A.means, [0, 0], "an IR tag cannot imply a return by game two");
assert.equal(injured.today.startNow.length, 0, "do not recommend a confirmed out player");

// The public matchup contains slot points, not a lock flag. A uniquely credited older game
// can establish a lock after a different later game completes, but live lag and DNP cannot.
{
  const g = (state, date, pts, dnp = false) => ({ state, date, pts, dnp });
  const old = g("done", "2026-12-14", 45.1);
  const later = g("done", "2026-12-17", 33.5);
  const live = g("live", "2026-12-17", 9);
  const dnp = g("done", "2026-12-17", 0, true);
  const duplicate = g("done", "2026-12-17", 45.1);
  const map = { a: [old, later], b: [old, live], c: [old, dnp], d: [old, duplicate], e: [old] };
  const ids = Object.keys(map), points = ids.map(() => 45.1);
  const run = marks => LockIn.lockEvidence(ids, points, id => map[id], marks);
  assert.deepEqual(Object.keys(run().inferred), ["0"]);
  assert.deepEqual(run().uncertain.map(x => x.pid), ["a","b","c","d","e"]);
  assert.deepEqual(run().locks, {}, "an inferred score does not close a user slot");
  assert.equal(run().uncertain.find(x => x.pid === "d").game, null);
  const result = run({ 1: { pid: "x", pts: 45.1 }, 2: { pid: "c", pts: 22 }, 4: { pid: "e", pts: 45.1, date: old.date } });
  assert.deepEqual(Object.keys(result.locks), ["4"]);
  assert.equal(result.locks[4].auto, undefined);
  assert.deepEqual(result.uncertain.map(x => x.pid), ["a","b","c","d"]);
}

// A missed visit doesn't invalidate a prior Sleeper lock. An explicit game ID is
// independent of what the latest score says and never transfers to a new occupant.
{
  const older = { gid: "mon", date: "2026-12-14", state: "done", pts: 56.5 };
  const newer = { gid: "wed", date: "2026-12-16", state: "done", pts: 31.3 };
  const run = (pid, points, mark) => LockIn.lockEvidence([pid], [points], () => [older, newer], { 0: mark });
  const recorded = { pid: "starter", gid: "mon", date: older.date, pts: 56.5, recordedAt: "2026-12-16T00:00:00Z" };
  const result = run("starter", 31.3, recorded);
  assert.equal(result.locks[0].pts, 56.5);
  assert.equal(result.uncertain.length, 0);
  assert.equal(result.inferred[0], undefined);
  assert.equal(run("starter", 56.5, recorded).locks[0].pts, 56.5);
  assert.equal(run("starter", 31.3, { ...recorded, gid: null }).locks[0].pts, 56.5);
  assert.equal(LockIn.lockEvidence(["starter"], [31.3], () => [newer], { 0: recorded }).locks[0].pts, 56.5);
  assert.equal(run("new-player", 12, recorded).locks[0], undefined);
  assert.equal(run("starter", 12, { ...recorded, gid: "missing", recordedAt: null }).locks[0], undefined);
  assert.equal(LockIn.creditedGame([older, newer], 56.5), null, "Monday can be recorded but not newly locked after Wednesday");
}

// Exact, one-slot opportunity cost: a bench player's past 100 can never count,
// but his remaining 70-point game makes an ordinary starter score worth holding.
{
  const historical = (pts, gid = "mon") => ({ gid, date: "2026-12-14", state: "done", pts, lineupEligible: true });
  const projected = (pts, date = "2026-12-20") => ({ gid: date, date, state: "upcoming", proj: pts });
  const starter = { slot: 0, hist: Array(10).fill(25), games: [historical(42)] };
  const bench = n => ({ slot: null, hist: Array(10).fill(n), games: [historical(100), projected(n)] });
  const input = { slots: ["G"], fits: () => true, today: "2026-12-19", rosterTargets: true, goal: "win",
    cushion: 8, cfg: { runs: 10000 }, oppTotals: Array(20).fill(39) };
  const high = LockIn.plan({ ...input, players: { starter, bench: bench(70) } });
  assert.equal(high.decisions[0].rec, "hold", "preserve the only slot for a better future bench game");
  assert.equal(high.decisions[0].benchAlternative.pid, "bench");
  assert.ok(Math.abs(high.decisions[0].lockAt - 66.5) < 1, "hold target matches the expected 70 × 95% alternative");
  assert.equal(high.info.bench.candidate, null);
  assert.equal(high.nextTargets.bench.game.date, "2026-12-20", "targets aren't limited to today");
  const low = LockIn.plan({ ...input, players: { starter, bench: bench(25) } });
  assert.equal(low.decisions[0].rec, "lock", "do not count the old 100-point bench game");
  const spare = LockIn.plan({ ...input, slots: ["G", "UTIL"], players: { starter, bench: bench(70) } });
  assert.equal(spare.decisions[0].rec, "lock", "don't block a lock when both scores can fit");
  const flexible = { ...starter, slot: 2, games: [historical(90)] };
  const positions = { flexible: ["G", "F", "UTIL"], specialist: ["G", "UTIL"], center: ["UTIL"] };
  const alternate = LockIn.plan({ ...input, goal: "points", slots: ["G", "F", "UTIL"],
    fits: (id, slot) => positions[id].includes(slot), players: { flexible, specialist: bench(75), center: bench(65) } });
  assert.equal(alternate.decisions[0].rec, "lock");
  assert.equal(alternate.decisions[0].lockSlot, 1, "lock into F to save the G and UTIL slots for both specialists");
  const recorded = LockIn.plan({ ...input, locks: { 0: { pid: "starter", pts: 42 } }, players: { starter, bench: bench(70) } });
  assert.equal(recorded.projected.total, 42);
  assert.equal(recorded.decisions.length, 0);
  assert.equal(recorded.nextTargets.bench, undefined, "a recorded lock consumes the slot");
}

// An interchangeable pair of open positions is still scarce if two better
// players can use them tomorrow. The old per-slot simulation banked the
// 22-point game tonight, lowering the other player's target to about 21.
{
  const future = (pts, date) => ({ date, state: "upcoming", proj: pts });
  const players = {
    starter: { slot: 0, hist: Array(10).fill(34), games: [
      { date: "2026-12-25", state: "done", pts: 21.7, lineupEligible: true },
      future(34, "2026-12-27"),
    ] },
    other: { slot: 1, hist: Array(10).fill(22), games: [future(22, "2026-12-26")] },
    bench: { slot: null, hist: Array(10).fill(38), games: [future(38, "2026-12-27")] },
  };
  const input = { slots: ["F", "F"], fits: () => true, today: "2026-12-26",
    players, goal: "points", cfg: { runs: 4000 } };
  const pair = LockIn.plan(input);
  const d = pair.decisions.find(d => d.pid === "starter");
  assert.equal(d.rec, "hold", "do not bank 21.7 at the expense of two better future players");
  assert.ok(d.lockAt >= 32.3 && d.lockAt < 34, "target accounts for the second-best feasible future game");
  assert.ok(pair.projected.total > 66, "the simulated policy waits for the two better games");
  const spare = LockIn.plan({ ...input, slots: ["F", "F", "UTIL"], players: {
    ...players, starter: { ...players.starter, games: [players.starter.games[0]] },
  } });
  assert.equal(spare.decisions[0].rec, "lock", "bank a final game if the two future players can still fit");
  const last = LockIn.plan({ ...input, slots: ["F"], players: {
    starter: players.starter, bench: players.bench,
  } });
  assert.equal(last.decisions[0].rec, "hold");
  assert.ok(last.decisions[0].lockAt >= 36.1, "the only open slot is worth the stronger bench player's continuation");
}

// A flexible leader must not crowd a specialist out of the simulated lineup.
{
  const end = "2026-12-20";
  const first = "2026-12-19";
  const future = n => ({ date: end, state: "upcoming", proj: n });
  const constant = (n, position) => ({ position, slot: null, hist: Array(10).fill(n), games: [future(n)] });
  const players = { dual: constant(60, ["G","F"]), guard: constant(50, ["G"]), wing: constant(10, ["F"]) };
  const n = LockIn.plan({ slots: ["G","F"], players, fits: (id, sl) => players[id].position.includes(sl),
    today: end, goal: "points", cfg: { runs: 10000 } });
  assert.deepEqual(n.today.lineup, { 0: "guard", 1: "dual" });
  // Exact expectation for the chosen 60 and 50 point games with 95% participation.
  assert.ok(Math.abs(n.projected.total - 104.5) < .5, n.projected.total + " vs 104.5 expected");
  const done = pts => ({ date: first, state: "done", pts, lineupEligible: true });
  const picks = { util: { slot: 1, hist: [], games: [done(55)] },
    guard: { slot: 0, hist: [], games: [done(40)] }, wing: constant(5, ["F"]) };
  const b = LockIn.plan({ slots: ["G","UTIL"], players: picks, fits: (id, sl) => id !== "wing" || sl === "UTIL", today: end });
  assert.deepEqual(b.decisions.map(x => [x.pid, x.slot, x.lockSlot, x.moveFrom]), [["util",1,1,null],["guard",0,0,null]]);
  assert.equal(b.projected.total, 95);
  const solo = LockIn.plan({ slots: ["G"], players: { guard: { slot: 0, hist: [], games: [done(42)] } },
    fits: () => true, today: end });
  assert.equal(solo.decisions[0].target, 42, "passing without a replacement does not erase the posted score");
  const injuredFinal = LockIn.plan({ slots: ["G"], players: { guard: { slot: 0, injury: "Out", hist: [], games: [
    { ...done(42), lineupEligible: false }, { ...future(50), state: "done", pts: 0, dnp: true },
  ] } }, fits: () => true, today: end });
  assert.equal(injuredFinal.projected.total, 0, "final game DNP does not restore earlier points");
}

const box = vm.createContext({ console });
box.window = box; box.TradeEngine = { suggest: o => { box.trade = o; return []; } };
for (const f of ["js/draft.js", "nba/analysis.js"]) vm.runInContext(fs.readFileSync(path.join(__dirname, "..", f), "utf8"), box);
const names = { dual: "Sample Dual", guard: "Sample Guard", forward: "Sample Forward", utility: "Sample Utility" };
const pos = { dual: ["SG", "SF"], guard: ["SG"], forward: ["SF"], utility: ["C"] };
const players = Object.fromEntries(Object.keys(pos).map(id => [id, { full_name: names[id], fantasy_positions: pos[id] }]));
const ranks = Object.keys(pos).map((id, i) => ({ name: names[id], rank: i + 1 }));
box.WaiverAnalysis.analyze({ league: { roster_positions: ["G", "F", "UTIL", "BN"] }, rosters: [
  { roster_id: 1, players: ["dual", "utility"] }, { roster_id: 2, players: ["guard", "forward"] }
], players }, ranks, 1, {});
assert.equal(box.trade.strength(["dual"]), 10000, "one dual-eligible player starts once");
assert.equal(box.trade.strength(["utility"]), box.trade.value("utility"), "a UTIL contribution is not discarded");
const legal = ["dual", "guard", "forward", "utility"];
assert.ok(Math.abs(box.trade.strength(legal) - legal.slice(0, 3).reduce((sum, p) => sum + box.trade.value(p), 0)) < 1e-8);
assert.equal(box.trade.backupStrength(["dual"]), 0, "a starter can't also be a backup");

// The fast trade matcher should agree with the established exact optimizer
// across lineups that require reassignment of a flexible first pick.
const NBA = require("../nba/analysis");
let seed = 314159;
const rand = n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 12) % n;
for (let trial = 0; trial < 200; trial++) {
  const ids = Array.from({ length: 6 }, (_, i) => "p" + i);
  const groups = ["G", "F", "C"];
  const data = Object.fromEntries(ids.map(id => [id, { groups: groups.filter(() => rand(4) > 1), value: rand(10000) }]));
  const sl = Array.from({ length: 4 }, () => [...groups, "UTIL"][rand(4)]);
  assert.equal(NBA.marketLineup(ids, data, sl).total, NBA.bestLineup(ids, data, sl).total);
}

const league = { season: "2026", roster_positions: ["QB", "RB", "BN", "BN"] };
const samplePlayers = Object.fromEntries(["q1", "q2", "r1", "r2", "otherq"].map(id => [
  id, { fantasy_positions: [id.includes("q") ? "QB" : "RB"] }
]));
const values = { sources: { ktc: {
  dynasty: { "1qb": { q1: [10000, 0], q2: [9500, 0], r1: [8000, 0], r2: [1000, 0], otherq: [3500, 0] } },
  redraft: { "1qb": { q1: [6000, 0], r1: [5300, 0], r2: [750, 0] } }
} } };
const data = { league, players: samplePlayers, rosters: [{ roster_id: 1, players: ["q1", "q2", "r1", "otherq"] }] };
const run = opts => NFL.analyze(data, values, null, 1, { trades: false, ...opts });
assert.equal(run().moves.length, 0, "a depth fix cannot discard a 3500 asset for a 1000 asset");
assert.equal(run().waivers.find(p => p.id === "r2").drop, null);
assert.equal(run({ winNow: 1 }).info.q2.redraft, null);
assert.equal(run({ winNow: 1 }).info.q2.value, 9500, "missing redraft value must not zero a dynasty asset");
values.sources.ktc.dynasty["1qb"].r2 = [5000, 0];
assert.equal(run().moves[0].drop.id, "otherq", "still recommend a value-preserving depth fix");
values.sources.ktc.redraft["1qb"].q2 = [0, 0];
assert.equal(run({ winNow: 1 }).info.q2.value, 0, "a supplied zero is not a missing estimate");

const injuredLeague = { season: "2026", roster_positions: ["TE", "BN", "BN"] };
const injuryCheck = status => NFL.analyze({ league: injuredLeague, rosters: [{ roster_id: 1, players: ["backup"] }], players: {
  backup: { fantasy_positions: ["TE"] }, target: { fantasy_positions: ["TE"], injury_status: status },
}}, { sources: { ktc: { dynasty: { "1qb": { backup: [1500, 0], target: [2823, 0] } },
  redraft: { "1qb": { target: [4334, 0] } } } } }, null, 1, { winNow: .8, trades: false });
assert.equal(Math.round(injuryCheck(null).info.target.value), 4032);
for (const status of ["Out", "IR"]) {
  const evaluated = injuryCheck(status);
  assert.equal(evaluated.info.target.value, 2823, "no redraft uplift when availability is ruled out");
  assert.equal(evaluated.info.target.redraft, 4334, "leave the source value auditable");
  assert.equal(evaluated.waivers.find(p => p.id === "target").drop, null, "no claim when unavailable");
  assert.ok(!evaluated.moves.some(m => m.add.id === "target"));
}
