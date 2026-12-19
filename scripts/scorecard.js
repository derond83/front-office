#!/usr/bin/env node
"use strict";

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { findTeam, weekStrength, replayLineup, averageAllPlay } = require("../js/performance.js");

const ROOT = path.resolve(__dirname, "..");
const SLEEPER = "https://api.sleeper.app/v1";
const ESPN = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard";
const LIMIT = 16 * 1024 * 1024;
const git = args => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: LIMIT, stdio: ["ignore", "pipe", "pipe"] });
const safeId = x => /^\d+$/.test(String(x));
const iso = s => typeof s === "string" ? Date.parse(s) : NaN;

function parseAssignment(s) {
  // Generated files are JS assignments to JSON, not executable input here.
  const marker = s.includes("] = ") && s.startsWith("(window.LEAGUE_SNAPSHOTS") ? "] = " : " = ";
  const split = s.indexOf(marker);
  if (split < 0) throw new Error("Unrecognized generated file");
  return JSON.parse(s.slice(split + marker.length).trim().replace(/;$/, ""));
}
function local(file) { return parseAssignment(fs.readFileSync(path.join(ROOT, file), "utf8")); }
function historical(commit, file) { return parseAssignment(git(["show", commit + ":" + file])); }

async function fetchJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
}

async function nflWeek(season, week) {
  try {
    const { events } = await fetchJson(ESPN + "?" + new URLSearchParams({ dates: String(season), seasontype: "2", week: String(week) }));
    if (!Array.isArray(events) || events.length < 10 || events.some(e =>
      e.week?.number !== week || Number(e.season?.year) !== Number(season) || e.season?.type !== 2 ||
      !e.status?.type?.completed || !Number.isFinite(iso(e.date)))) return null;
    return new Date(Math.min(...events.map(e => iso(e.date)))).toISOString();
  } catch (_) { return null; }
}
function revisions() {
  try {
    return git(["log", "-n", "220", "--format=%H%x09%cI", "--", "data/nfl/proj.js"])
      .trim().split("\n").filter(Boolean).map(line => line.split("\t"));
  } catch (_) { return []; }
}
function replaySource(leagueId, season, week, kickoffAt, commits) {
  const cutoff = iso(kickoffAt);
  const choices = commits.filter(([, at]) => iso(at) < cutoff)
    .sort((a, b) => iso(b[1]) - iso(a[1]));
  for (const [commit, committedAt] of choices) {
    try {
      const p = historical(commit, "data/nfl/proj.js");
      if (Number(p.season) !== Number(season) || p.week !== week || !(iso(p.updated) < cutoff)) continue;
      const snap = historical(commit, "data/leagues/" + leagueId + ".js");
      if (String(snap.league.season) !== String(season) || !(iso(snap.fetched) < cutoff) ||
          snap.matchups?.week !== week) continue;
      const players = historical(commit, "data/nfl/players.js");
      return { snap, players, projections: p.players, projectionAt: p.updated,
        snapshotAt: snap.fetched, committedAt, kickoffAt, commit: commit.slice(0, 7) };
    } catch (_) { /* A commit can lack a committed snapshot for this league. */ }
  }
  return null;
}

function options(argv) {
  const out = { weeks: 3, sport: "all", team: "", league: "", roster: "" };
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i].replace(/^--/, "");
    if (key === "help") return null;
    if (!Object.hasOwn(out, key) || argv[i + 1] == null || argv[i + 1].startsWith("--")) throw new Error("Invalid option: " + argv[i]);
    out[key] = argv[++i];
  }
  out.weeks = Number(out.weeks);
  if (!Number.isInteger(out.weeks) || out.weeks < 1 || out.weeks > 10 ||
      !["all", "nba", "nfl"].includes(out.sport) || (out.league && !safeId(out.league)) ||
      (out.roster && (!out.league || !safeId(out.roster))) || (!out.team.trim() && !out.roster)) {
    throw new Error('Use --team "Team name" or --league ID --roster ID; --weeks 1–10; --sport nfl|nba|all');
  }
  return out;
}
const fmt = x => x == null ? "—" : x.toFixed(1);
const delta = x => x == null ? "—" : (x > 0 ? "+" : "") + fmt(x);
const clean = s => String(s).replace(/[|\r\n]/g, " ");

async function main() {
  const opt = options(process.argv.slice(2));
  if (!opt) {
    console.log('Usage: node scripts/scorecard.js --team "Team name" [--weeks 3] [--sport nfl|nba|all]');
    console.log('Override team resolution for one bundled league: --league ID --roster ID');
    return;
  }
  const config = JSON.parse(fs.readFileSync(path.join(ROOT, "leagues.json"), "utf8"));
  const ids = opt.league ? [opt.league] : config.leagues;
  const commits = revisions();
  const reports = [];
  for (const key of ids) {
    if (!safeId(key)) continue;
    const snap = local("data/leagues/" + key + ".js");
    const { sport, season } = snap.league;
    if (!["nfl", "nba"].includes(sport) || (opt.sport !== "all" && opt.sport !== sport)) continue;
    const proj = local("data/" + sport + "/proj.js");
    const currentWeek = sport === "nfl" && Number(snap.state?.season) === Number(season) &&
      snap.state.season_type === "post" ? Math.max(proj.week, Number(snap.state.week) || 0) : proj.week;
    if (Number(proj.season) !== Number(season) || !Number.isInteger(currentWeek)) continue;
    const rosterId = opt.roster || findTeam(snap, opt.team);
    if (!rosterId) {
      console.error(sport.toUpperCase() + ": no unique roster match; use --league and --roster.");
      continue;
    }
    const expected = snap.league.total_rosters ?? snap.rosters.length;
    const weeks = [];
    let paired = 0, pairedDelta = 0;
    for (let week = Math.max(1, currentWeek - opt.weeks); week < currentWeek; week++) {
      let rows;
      try { rows = await fetchJson(SLEEPER + "/league/" + key + "/matchups/" + week); }
      catch (e) { weeks.push({ week, reason: "Sleeper results unavailable (" + e.message + ")" }); continue; }
      const nflRegular = sport === "nfl" && week <= 18;
      const kickoff = nflRegular ? await nflWeek(season, week) : null;
      if (nflRegular && !kickoff) { weeks.push({ week, reason: "Could not verify NFL week finished" }); continue; }
      const strength = weekStrength(rows, rosterId, expected);
      if (!strength) { weeks.push({ week, reason: "Missing or incomplete league scores" }); continue; }
      const rec = { week, strength };
      if (sport === "nfl") {
        const source = kickoff && replaySource(key, season, week, kickoff, commits);
        if (source) {
          const oldRoster = source.snap.rosters.find(r => String(r.roster_id) === rosterId);
          const finalRow = rows.find(r => String(r.roster_id) === rosterId);
          const replay = replayLineup({ ...source, roster: oldRoster, finalRow,
            slots: source.snap.league.roster_positions.filter(s => !["BN", "IR", "TAXI"].includes(s)),
            scoring: source.snap.league.scoring_settings });
          if (replay.status === "replayed") {
            rec.replay = replay; rec.commit = source.commit;
            if (replay.frontOffice.delta != null && replay.baseline.delta != null) {
              paired++; pairedDelta += replay.frontOffice.delta - replay.baseline.delta;
            }
          } else rec.reason = replay.reason;
        } else rec.reason = "No complete pre-kickoff inputs";
      }
      weeks.push(rec);
    }
    reports.push({ sport, name: snap.league.name, weeks, paired, pairedDelta });
  }
  if (!reports.length) { console.error("No eligible league/roster matched."); process.exitCode = 1; return; }
  for (const { sport, name, weeks, paired, pairedDelta } of reports) {
    console.log("\n## " + sport.toUpperCase() + " · " + clean(name));
    console.log("| Week | Points | H2H by score | League rank | All-play W–T–L | vs median | Behind first | App replay Δ | Projections-only Δ |");
    console.log("|---:|---:|:---|:---|:---|---:|---:|---:|---:|");
    const valid = weeks.filter(w => w.strength);
    const h2h = { W: 0, L: 0, T: 0 };
    for (const { week, strength: s, replay } of valid) {
      const result = s.opponentPoints == null ? "—" : s.points > s.opponentPoints ? "W" : s.points < s.opponentPoints ? "L" : "T";
      if (result !== "—") h2h[result]++;
      console.log("| " + [week, fmt(s.points), result, s.rank + "/" + s.teams, [s.wins, s.ties, s.losses].join("–"),
        delta(s.medianDelta), fmt(s.topGap), delta(replay?.frontOffice.delta), delta(replay?.baseline.delta)].join(" | ") + " |");
    }
    const games = h2h.W + h2h.L + h2h.T;
    console.log("\nHead-to-head by reported score: " + (games ? [h2h.W, h2h.L, h2h.T].join("–") + " (W–L–T)" : "not available") + ".");
    const ap = averageAllPlay(valid.map(w => w.strength));
    console.log("\nAll-play rate: " + (ap == null ? "not available" : (100 * ap).toFixed(1) + "%") +
      " across " + valid.length + " scored week(s).");
    if (sport === "nfl") console.log("App vs projections-only on " + paired + " comparable week(s): " +
      (paired ? delta(pairedDelta / paired) + " points per week (not a tuning verdict)." : "no reliable sample."));
    for (const w of weeks) {
      if (w.reason) console.log("Week " + w.week + ": " + w.reason + ".");
      if (w.replay) {
        const r = w.replay;
        const p = w.strength.opponentPoints;
        const flip = p != null && r.frontOffice.points != null &&
          (w.strength.points > p) !== (r.frontOffice.points > p);
        console.log("Week " + w.week + ": replay inputs " + w.commit +
          (r.frontOffice.delta == null || r.baseline.delta == null ? "; unresolved player outcomes or roster changes" : "") +
          (flip ? "; replay changes whether you outscore that opponent, holding their score fixed" : "") + ".");
      }
    }
    if (!weeks.length) console.log("No completed weeks in the selected season window.");
    if (sport === "nba") console.log("NBA uses recorded matchup totals only. It does not replay Lock-In decisions.");
  }
  console.log("\nReplay Δ is versus the actual lineup. This is reconstructed advice, not proof it was shown or acted on. No Sleeper writes.");
}

main().catch(err => { console.error(err.message); process.exitCode = 1; });
