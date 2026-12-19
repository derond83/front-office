"use strict";

// Read-only evaluation; never labels a historical replay as advice that was shown.
const Lineup = require("./lineup.js");
const id = (x) => x == null || x === "" || String(x) === "0" ? null : String(x);
const number = (x) => typeof x === "number" && Number.isFinite(x);
const instant = (x) => typeof x === "string" ? Date.parse(x) : NaN;
const normalize = (x) => String(x ?? "").trim().replace(/\s+/g, " ").toLowerCase();

function findTeam(snapshot, name) {
  const label = normalize(name);
  if (!label) return null;
  const owners = new Set(snapshot.users.filter(u => [u.team_name, u.display_name, u.metadata?.team_name]
    .some(n => normalize(n) === label)).map(u => String(u.user_id)));
  const ids = new Set(snapshot.rosters.filter(r => [r.owner_id, ...(r.co_owners || [])]
    .some(owner => owner != null && owners.has(String(owner)))).map(r => String(r.roster_id)));
  return ids.size === 1 ? [...ids][0] : null;
}

function weekStrength(rows, rosterId, expectedTeams) {
  if (!Array.isArray(rows) || !Number.isInteger(expectedTeams) || expectedTeams < 2 ||
      rows.length !== expectedTeams || rows.some(row => id(row.roster_id) == null || !number(row.points)) ||
      new Set(rows.map(row => id(row.roster_id))).size !== expectedTeams) return null;
  const mine = rows.find(row => id(row.roster_id) === id(rosterId));
  if (!mine || !rows.some(row => row.points !== 0) ||
      !Array.isArray(mine.starters) || !mine.starters.some(id)) return null;
  const others = rows.filter(row => row !== mine);
  const wins = others.filter(row => row.points < mine.points).length;
  const ties = others.filter(row => row.points === mine.points).length;
  const losses = others.length - wins - ties;
  const sorted = rows.map(row => row.points).sort((a, b) => a - b);
  const median = (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
  const opponents = mine.matchup_id == null ? [] : others.filter(row => row.matchup_id === mine.matchup_id);
  return {
    points: mine.points, rank: losses + 1, teams: rows.length, wins, ties, losses,
    medianDelta: mine.points - median, topGap: sorted.at(-1) - mine.points,
    opponentPoints: opponents.length === 1 ? opponents[0].points : null,
  };
}

function replayLineup({ slots, roster, players, projections, scoring, finalRow, snapshotAt, projectionAt, committedAt, kickoffAt }) {
  const cutoff = instant(kickoffAt);
  const sourceTimes = [snapshotAt, projectionAt, committedAt].map(instant);
  if (!Number.isFinite(cutoff) || sourceTimes.some(t => !Number.isFinite(t) || t >= cutoff)) {
    return { status: "unscored", reason: "No verified pre-kickoff inputs" };
  }
  if (!Array.isArray(slots) || !slots.length || slots.length > 16 ||
      slots.some(slot => !Object.hasOwn(Lineup.NFL_SLOTS, slot)) ||
      !roster || !Array.isArray(roster.players) || !Array.isArray(finalRow?.starters) ||
      !number(finalRow.points) || finalRow.starters.length !== slots.length ||
      !players || !projections || !scoring) {
    return { status: "unscored", reason: "Missing scoring, starters, or supported slots" };
  }
  const heldOut = new Set([...(roster.reserve || []), ...(roster.taxi || [])].map(id));
  const active = [...new Set(roster.players.map(id).filter(p => p && !heldOut.has(p)))];
  if (!active.length) return { status: "unscored", reason: "No available roster snapshot" };
  const fits = (p, slot) => ((players[p]?.fantasy_positions) ||
    (/^[A-Z]{2,3}$/.test(p) ? ["DEF"] : [])).some(pos => Lineup.NFL_SLOTS[slot].includes(pos));
  const raw = p => Lineup.score(projections[p]?.s, scoring);
  const adjusted = p => raw(p) * (Lineup.AVAILABLE[players[p]?.injury_status] ?? 1);
  const current = finalRow.starters.map(id);
  if (new Set(current.filter(Boolean)).size !== current.filter(Boolean).length) {
    return { status: "unscored", reason: "Actual starters contain duplicates" };
  }
  const currentSet = new Set(current.filter(Boolean));
  // Changes after the snapshot can make a replacement unattainable. Use only
  // counterfactual plays still attributable to this roster in the final matchup.
  const finalRoster = new Set([...(finalRow.players || []), ...current].map(id).filter(Boolean));
  const scores = finalRow.players_points || {};
  function grade(project) {
    const lineup = Lineup.optimize(slots, active, fits, project);
    const picks = new Set(lineup.filter(Boolean));
    const added = [...picks].filter(p => !currentSet.has(p));
    const removed = [...currentSet].filter(p => !picks.has(p));
    if (added.some(p => !finalRoster.has(p)) || [...added, ...removed].some(p => !number(scores[p]))) {
      return { lineup, delta: null, points: null };
    }
    const delta = added.reduce((sum, p) => sum + scores[p], 0) - removed.reduce((sum, p) => sum + scores[p], 0);
    return { lineup, delta, points: finalRow.points + delta };
  }
  return { status: "replayed", current, baseline: grade(raw), frontOffice: grade(adjusted) };
}

function averageAllPlay(weeks) {
  return weeks.length ? weeks.reduce((sum, w) => sum + (w.wins + w.ties / 2) / (w.teams - 1), 0) / weeks.length : null;
}
module.exports = { findTeam, weekStrength, replayLineup, averageAllPlay };
