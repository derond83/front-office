"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

async function run() {
  const env = vm.createContext({ console });
  env.window = env;
  const load = (file) => vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), env, { filename: file });
  for (const file of ["js/common.js", "js/trades.js", "js/draft.js", "js/lineup.js", "data/home.js",
    "data/nfl/players.js", "data/nfl/values.js", "data/nfl/idp.js", "data/nfl/proj.js", "nfl/analysis.js", "nfl/view.js",
    "data/nba/players.js", "data/nba/rankings.js", "data/nba/keeper.js", "data/nba/proj.js", "nba/analysis.js", "nba/view.js"]) load(file);

  const ctx = { id: "123", data: { rosters: [{ roster_id: 2, owner_id: "o" }], users: [{ user_id: "o", team_name: "<Rival>" }] }, source: "live" };
  const html = env.DH.actionsHtml(ctx, {
    lineup: "<p>Start example</p>", inSeason: true, moves: [{ add: { name: "<Add>" }, drop: { name: "Drop me" }, starts: true }],
    trades: [{ give: ["a"], get: ["b"], partner: 2, fills: ["RB"], myGain: 5, myValue: -7, myDrop: ["c"] }],
    info: { a: { name: "Send" }, b: { name: "Target" }, c: { name: "Release" } }, formatTrade: (v) => String(v),
  });
  for (const text of ["What to do next", "Start example", "&lt;Add&gt;", "Drop me", "&lt;Rival&gt;", "Target",
    "modeled starter value +5", "dynasty value −7", "Release"]) assert.ok(html.includes(text), text);
  assert.ok(!html.includes("<Rival>"));
  const noAdvice = env.DH.actionsHtml(ctx, { lineup: "", inSeason: false, moves: [], trades: [], info: {}, formatTrade: String });
  assert.match(noAdvice, /No active weekly matchup/);
  assert.match(noAdvice, /No add\/drop clears/);
  assert.match(noAdvice, /No trade clears/);
  assert.doesNotMatch(noAdvice, /href="#\/123\/matchup"/);
  const guessed = env.DH.actionsHtml({ ...ctx, teamGuessed: true }, { moves: [], trades: [] });
  assert.match(guessed, /Choose your team/);
  assert.doesNotMatch(guessed, /Add \/ drop/);

  for (const l of env.HOME_LEAGUES) {
    load(`data/leagues/${l.id}.js`);
    const snap = env.LEAGUE_SNAPSHOTS[l.id], sport = l.sport;
    const el = { innerHTML: "" };
    const data = { ...snap, players: sport === "nfl" ? env.SLEEPER_PLAYERS_NFL : env.SLEEPER_PLAYERS_NBA,
      league: { ...snap.league, status: "in_season" } };
    const o = { id: l.id, data, rosterId: data.rosters[0].roster_id, entry: l, tab: "team", source: "snapshot",
      fetched: snap.fetched, store: { get: (k, v) => k === "options" ? { matchupMode: "all" } : v, set() {} },
      rerender() {} };
    env.DH.sleeper = { get: async () => data.matchups.teams };
    // First render can show a loading state; render again after the mocked matchup read.
    env.DH.sports[sport].render(o, el);
    await new Promise((resolve) => setImmediate(resolve));
    env.DH.sports[sport].render(o, el);
    for (const label of ["What to do next", "Start / sit", "Add / drop", "Trades"]) assert.ok(el.innerHTML.includes(label), sport + " " + label);
    assert.match(el.innerHTML, /Open full matchup/);
    assert.doesNotMatch(el.innerHTML, /undefined|NaN/);
  }
  env.document = { addEventListener() {} };
  load("js/lockin.js");
  load("nba/lockin-view.js");
  env.DH.loadScript = async () => {};
  const nba = env.HOME_LEAGUES.find((l) => l.sport === "nba");
  const snap = env.LEAGUE_SNAPSHOTS[nba.id];
  const gameWeek = snap.state.week;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const players = env.SLEEPER_PLAYERS_NBA;
  const pid = snap.rosters[0].players.find((p) => players[p]?.team);
  const team = players[pid].team;
  const schedule = [{ game_id: "g1", week: gameWeek, date: today, status: "pre_game", home: { team }, away: { team: "OTHER" } }];
  env.fetch = async (url) => ({ ok: true, json: async () => url.includes("/schedule/") ? schedule : [] });
  env.DH.sleeper = { get: async () => snap.matchups.teams };
  const lockCtx = { id: nba.id, data: { ...snap, players, league: { ...snap.league, status: "in_season" } }, entry: nba,
    rosterId: snap.rosters[0].roster_id, tab: "team", source: "live", store: { get: (k, d) => d, set() {} }, rerender() {} };
  const lockEl = { innerHTML: "" };
  for (let attempt = 0; attempt < 3; attempt++) {
    env.DH.sports.nba.render(lockCtx, lockEl);
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.match(lockEl.innerHTML, /Start \/ sit \/ lock/);
  assert.match(lockEl.innerHTML, /action-locks|No lineup or Lock-In change/);
  assert.doesNotMatch(lockEl.innerHTML, /Waiting for current starters/);
  console.log("Action cards passed on both bundled league Team renderers");
}
run().catch((err) => { console.error(err); process.exitCode = 1; });
