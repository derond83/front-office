"use strict";

const finite = n => typeof n === "number" && Number.isFinite(n);
const time = s => typeof s === "string" ? Date.parse(s) : NaN;
const key = (x, fields) => JSON.stringify(fields.map(k => String(x[k])));
const fixture = ["league", "season", "week", "roster"];

// A single fixed starter, one open slot, and one scheduled game left. This
// is conditional on starting him in that last game under Hold, not a team replay.
function gradeLock(row, d, ends) {
  if (!d.isolated || !["lock", "hold"].includes(d.app) || !["lock", "hold"].includes(d.baseline) ||
      !finite(d.points) || !d.game || !d.nextGame || String(d.game) === String(d.nextGame)) return null;
  const matching = ends.filter(e => e.final === true && key(e, [...fixture, "pid", "game"]) ===
    key({ ...row, pid: d.pid, game: d.nextGame }, [...fixture, "pid", "game"]));
  if (matching.length !== 1) return null;
  const next = matching[0], saved = time(row.recordedAt), started = time(next.startedAt), ended = time(next.endedAt);
  if (!Number.isFinite(saved) || !Number.isFinite(started) || !Number.isFinite(ended) ||
      saved >= started || ended <= started || !finite(next.points)) return null;
  const value = choice => choice === "lock" ? d.points : next.points;
  return { appPoints: value(d.app), baselinePoints: value(d.baseline), changed: d.app !== d.baseline };
}

function gradeFootball(row, weeks) {
  const matching = weeks.filter(w => w.final === true && key(w, fixture) === key(row, fixture));
  if (matching.length !== 1) return null;
  const w = matching[0];
  if (!(time(row.recordedAt) < time(w.endedAt)) || !finite(w.points) || !finite(w.opponentPoints) ||
      !Array.isArray(w.starters) || !Array.isArray(row.slots)) return null;
  const normalize = p => p == null || String(p) === "0" ? null : String(p);
  function set(ids) {
    if (!Array.isArray(ids) || ids.length !== row.slots.length) return null;
    const norm = ids.map(normalize).filter(Boolean);
    return new Set(norm).size === norm.length ? new Set(norm) : null;
  }
  const final = set(w.starters), app = set(row.app), baseline = set(row.baseline);
  if (!final || !app || !baseline) return null;
  const eligible = new Set((w.rosterPlayers || []).map(normalize).filter(Boolean));
  function total(side) {
    const add = [...side].filter(p => !final.has(p));
    const cut = [...final].filter(p => !side.has(p));
    // The feed must attribute all replacement outcomes to this roster.
    if (add.some(p => !eligible.has(p)) || [...add, ...cut].some(p => !finite(w.playerPoints?.[p]))) return null;
    return w.points + add.reduce((s, p) => s + w.playerPoints[p], 0) - cut.reduce((s, p) => s + w.playerPoints[p], 0);
  }
  const ap = total(app), bp = total(baseline);
  if (ap == null || bp == null) return null;
  const result = p => p > w.opponentPoints ? "W" : p < w.opponentPoints ? "L" : "T";
  return { app: result(ap), baseline: result(bp), actual: result(w.points), appPoints: ap, baselinePoints: bp,
    changed: [...app].some(p => !baseline.has(p)) || app.size !== baseline.size };
}

function evaluate(rows, outcomes = {}) {
  const nba = { captured: 0, scored: 0, disagreement: 0, netPointsVsBaseline: 0 };
  const nfl = { capturedWeeks: 0, scoredWeeks: 0, disagreement: 0, netPointsVsBaseline: 0,
    actual: { W: 0, L: 0, T: 0 }, app: { W: 0, L: 0, T: 0 }, baseline: { W: 0, L: 0, T: 0 } };
  const seenLocks = new Set(), seenFootball = new Set();
  // Use the first record for each decision/opponent week: repeated exports cannot inflate confidence.
  for (const row of rows.filter(r => r?.schema === 1 && Number.isFinite(time(r.recordedAt)))
    .sort((a, b) => time(a.recordedAt) - time(b.recordedAt))) {
    if (row.sport === "nba") for (const d of row.decisions || []) {
      const id = key({ ...row, pid: d.pid, game: d.game }, [...fixture, "pid", "game"]);
      if (seenLocks.has(id)) continue;
      seenLocks.add(id); nba.captured++;
      const g = gradeLock(row, d, outcomes.nba || []);
      if (g) { nba.scored++; nba.disagreement += Number(g.changed); nba.netPointsVsBaseline += g.appPoints - g.baselinePoints; }
    }
    if (row.sport === "nfl") {
      const id = key(row, fixture);
      if (seenFootball.has(id)) continue;
      seenFootball.add(id); nfl.capturedWeeks++;
      const g = gradeFootball(row, outcomes.nfl || []);
      if (g) {
        nfl.scoredWeeks++; nfl.disagreement += Number(g.changed); nfl.netPointsVsBaseline += g.appPoints - g.baselinePoints;
        for (const lane of ["actual", "app", "baseline"]) nfl[lane][g[lane]]++;
      }
    }
  }
  return { nfl, nba, scope: "NFL replay holds opponent score fixed; NBA scores one-slot lock choices only. Neither estimates causal win gains." };
}

module.exports = { evaluate, gradeLock, gradeFootball };
