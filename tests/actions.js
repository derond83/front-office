"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

async function run() {
  const env = vm.createContext({ console, URLSearchParams, AbortSignal });
  env.window = env;
  const load = (file) => vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), env, { filename: file });
  for (const file of ["js/common.js", "js/trades.js", "js/draft.js", "js/lineup.js", "data/home.js",
    "data/nfl/players.js", "data/nfl/values.js", "data/nfl/idp.js", "data/nfl/proj.js", "nfl/analysis.js", "nfl/view.js",
    "data/nba/players.js", "data/nba/rankings.js", "data/nba/keeper.js", "data/nba/proj.js", "nba/analysis.js", "nba/view.js"]) load(file);

  const tabsFor = (status, draft = null) => env.DH.visibleTabs(env.DH.leagueTabs, draft, { status }).map(t => t.id).join(",");
  assert.equal(tabsFor("post_season"), "today,matchup,moves,trades,team,league,settings");
  assert.equal(tabsFor("complete"), "today,moves,trades,team,league,settings");
  assert.equal(tabsFor("pre_draft", {}), "today,draft,moves,trades,team,league,settings");

  const ctx = { id: "123", data: { rosters: [{ roster_id: 2, owner_id: "o" }], users: [{ user_id: "o", team_name: "<Rival>" }] }, source: "live" };
  const html = env.DH.actionsHtml(ctx, {
    lineup: "<p>Start example</p>", inSeason: true, moves: [{ add: { name: "<Add>" }, drop: { name: "Drop me" }, starts: true }],
    trades: [{ give: ["a"], get: ["b"], partner: 2, fills: ["RB"], myGain: 5, myValue: 98, myMarketDelta: -7, myDrop: ["c"] }],
    info: { a: { name: "Send" }, b: { name: "Target" }, c: { name: "Release" } },
  });
  for (const text of ["What to do next", "Start example", "&lt;Add&gt;", "Drop me", "&lt;Rival&gt;", "Target",
    "Why it helps you", "give up some dynasty market value", "Also release", "Release"]) assert.ok(html.includes(text), text);
  assert.ok(!html.includes("<Rival>"));
  assert.doesNotMatch(html, /98/);
  assert.match(html, /Why it helps.*Fits into your modeled starting lineup/);
  assert.doesNotMatch(html, /See the numbers|Market value −7/);
  const noAdvice = env.DH.actionsHtml(ctx, { lineup: "", inSeason: false, moves: [], trades: [], info: {}, formatTrade: String });
  assert.match(noAdvice, /No active weekly matchup/);
  assert.match(noAdvice, /No waiver move recommended/);
  assert.match(noAdvice, /No trade recommended/);
  assert.doesNotMatch(noAdvice, /href="#\/123\/matchup"/);
  const guessed = env.DH.actionsHtml({ ...ctx, teamGuessed: true }, { moves: [], trades: [] });
  assert.match(guessed, /Choose your team/);
  assert.doesNotMatch(guessed, /Add \/ drop/);

  // The user's example: roster-fit value and starter value are not interchangeable.
  const nbaTrade = { give: ["a", "c"], get: ["b"], partner: 2, fills: ["C"], myStarterGain: 530, myGain: 625,
    myMarketDelta: -22, myValue: 212, fairness: 0.9, theirGain: 190, theirRanks: { C: 10 },
    myChanges: [["G", 1145], ["UTIL", -615]], shape: [
      { group: "F", before: 12, after: 10, target: 6 }, { group: "C", before: 6, after: 5, target: 4 },
    ], myDrop: ["r"], theirDrop: [] };
  const nbaInfo = { a: { name: "Your <First>" }, b: { name: "Their Guard" }, c: { name: "Your Center" }, r: { name: "<Release>" } };
  const brief = (t, compact) => env.DH.tradeBrief(t, nbaInfo, { compact, teams: 10 });
  const fullTrade = brief(nbaTrade, false);
  const topTrade = fullTrade.split("<details")[0];
  for (const label of ["biggest upgrade at guard", "10 forwards left", "5 centers left", "give up some dynasty market value",
    "help at center", "Also release", "&lt;Release&gt;"]) assert.ok(topTrade.includes(label), label);
  assert.doesNotMatch(topTrade, /625|1,145|Fair:|Value \+212|<Release>/);
  assert.match(fullTrade, /See the numbers[\s\S]*Your lineup \+ first backups[\s\S]*\+625/);
  assert.match(fullTrade, /Dynasty market value[\s\S]*−22[\s\S]*Value to your roster[\s\S]*\+212/);
  assert.match(fullTrade, /center: 10th of 10[\s\S]*About 10%/);
  assert.match(fullTrade, /utility −615/);
  assert.doesNotMatch(brief(nbaTrade, true), /See the numbers|10th of 10|\+625/);
  assert.match(brief({ ...nbaTrade, myStarterGain: -1 }, true), /weakens your starting lineup/);

  const waiver = { add: { name: "<Bench pick>", injury: "Questionable" }, drop: { name: "Drop choice" }, kind: "balance", fixes: ["LB"] };
  const waiverCards = env.DH.waiverCards([waiver, { add: { name: "Center add" }, fills: ["C"] }], {
    meta: () => "", playerDetails: () => "Rank 150", note: "Rank is dynasty context.", change: () => [["Difference", "+12"]],
  });
  const topWaiver = waiverCards.split("<details")[0];
  assert.match(topWaiver, /<span class="verb add">Add[\s\S]*&lt;Bench pick&gt;[\s\S]*<span class="verb drop">Drop[\s\S]*Drop choice/);
  assert.match(topWaiver, /Fills a gap at linebacker/);
  assert.match(topWaiver, /Check before claiming/);
  assert.doesNotMatch(topWaiver, /150|\+12|<Bench pick>/);
  assert.match(waiverCards, /See the numbers[\s\S]*Rank 150/);
  assert.match(waiverCards, /Open spot. No drop needed./);
  assert.doesNotMatch(waiverCards, /<details[^>]+ open/);
  const footballBrief = env.DH.tradeBrief({ ...nbaTrade, myChanges: [["WR", 500]], fills: ["QB"], shape: [] }, nbaInfo);
  assert.match(footballBrief, /biggest upgrade at wide receiver[\s\S]*help at quarterback/);

  for (const l of env.HOME_LEAGUES) {
    load(`data/leagues/${l.id}.js`);
    const snap = env.LEAGUE_SNAPSHOTS[l.id], sport = l.sport;
    const el = { innerHTML: "", querySelector: () => null };
    const data = { ...snap, players: sport === "nfl" ? env.SLEEPER_PLAYERS_NFL : env.SLEEPER_PLAYERS_NBA,
      league: { ...snap.league, status: "in_season" } };
    const original = String(data.rosters[0].players[0]);
    let storedProtection = [original];
    const o = { id: l.id, data, rosterId: data.rosters[0].roster_id, entry: l, tab: "today", source: "snapshot",
      fetched: snap.fetched, store: {
        get: (k, v) => k === "locked" ? storedProtection : k === "options" ? { matchupMode: "all" } : v,
        set: (k, value) => { assert.equal(k, "locked"); storedProtection = value; },
      },
      rerender() {} };
    env.DH.sleeper = { get: async () => data.matchups.teams };
    // First render can show a loading state; render again after the mocked matchup read.
    env.DH.sports[sport].render(o, el);
    await new Promise((resolve) => setImmediate(resolve));
    env.DH.sports[sport].render(o, el);
    for (const label of ["What to do next", "Start / sit", "Add / drop", "Trades"]) assert.ok(el.innerHTML.includes(label), sport + " " + label);
    assert.match(el.innerHTML, /Open full matchup/);
    assert.match(el.innerHTML, /aria-current="page"><span>Today/);
    assert.ok(el.innerHTML.indexOf("What to do next") < el.innerHTML.indexOf("Data sources"));
    assert.doesNotMatch(el.innerHTML, /data-r="summary"|data-r="players"/);
    env.DH.sports[sport].render({ ...o, tab: "team" }, el);
    assert.match(el.innerHTML, /aria-current="page"><span>Roster/);
    assert.match(el.innerHTML, /data-r="players"/);
    assert.doesNotMatch(el.innerHTML, /What to do next/);
    assert.doesNotMatch(el.innerHTML, /undefined|NaN/);
    assert.match(el.innerHTML, /Manage protected players/);
    assert.doesNotMatch(el.innerHTML, /data-protect-player|data-lock=|Never dropped|Suggested drop \/ keep|Drop for \/ keep/);
    env.DH.sports[sport].render({ ...o, tab: "moves" }, el);
    assert.match(el.innerHTML, /Recommended moves/);
    assert.doesNotMatch(el.innerHTML, /data-protect-player|data-lock=/);
    env.DH.sports[sport].render({ ...o, tab: "trades" }, el);
    assert.match(el.innerHTML, /Manage protected players/);
    assert.match(el.innerHTML, /data-trade-analyzer/);
    assert.match(el.innerHTML, /data-analyze-trade/);
    assert.doesNotMatch(el.innerHTML, /data-protect-player|data-lock=/);
    {
      assert.match(el.innerHTML, /You give[\s\S]*You get[\s\S]*Why it helps you[\s\S]*See the numbers/);
      assert.doesNotMatch(el.innerHTML, /Fills their|Fair:|Your starters \+/);
    }
    const settings = { ...o, tab: "settings" };
    env.DH.sports[sport].render(settings, el);
    assert.match(el.innerHTML, /<h2>Protected players<\/h2>/);
    assert.match(el.innerHTML, new RegExp(`data-protect-player="${original}" checked`));
    assert.match(el.innerHTML, /Find a rostered player/);
    assert.match(el.innerHTML, /1 protected/);
    const previousRefocus = env.DH.refocus;
    env.DH.refocus = () => {};
    env.CSS = { escape: String };
    const input = { checked: false, dataset: { protectPlayer: original }, matches: q => q === "[data-protect-player]" };
    el.onchange({ target: input });
    assert.equal(storedProtection.length, 0);
    input.checked = true;
    el.onchange({ target: input });
    assert.equal(storedProtection.join(","), original);
    env.DH.refocus = previousRefocus;

  }
  // Exercise the same rendering entry point as the NFL Team and Matchup tabs:
  // live schedule + current Sleeper starters + a starter who is already locked.
  env.AbortSignal = AbortSignal;
  env.URLSearchParams = URLSearchParams;
  const now = Date.parse("2030-12-19T23:00:00Z");
  let tick = now, failSchedule = false;
  env.Date = class extends Date { static now() { return tick; } };
  const projSaved = env.PROJ_NFL;
  env.PROJ_NFL = { season: 2030, week: 15, updated: "2030-12-19T21:00:00Z",
    players: { fixed: { s: { pts: 12 } }, qb: { s: { pts: 25 } }, wr: { s: { pts: 10 } }, sub: { s: { pts: 16 } } } };
  const mock = (abbreviations, hours, state) => ({
    season: { year: 2030, type: 2 }, week: { number: 15 }, date: new Date(now + hours * 3_600_000).toISOString(),
    status: { type: { state, completed: state === "post" } },
    competitions: [{ competitors: abbreviations.map(abbreviation => ({ team: { abbreviation } })) }]
  });
  env.fetch = async url => {
    assert.match(url, /scoreboard\?dates=2030&seasontype=2&week=15/);
    if (failSchedule) throw new Error("No verified schedule");
    return { ok: true, json: async () => ({ events: [mock(["PHI", "WAS"], -4, "post"), mock(["DAL", "NYG"], 24, "pre"), mock(["BUF", "MIA"], 20, "pre")] }) };
  };
  env.DH.sleeper = { get: async () => [{ roster_id: 1, starters: ["fixed", "wr"], starters_points: [19, 0] }] };
  const gameCtx = { id: "9915", rosterId: 1, store: { get: (k, v) => v }, rerender() {}, data: {
    league: { season: "2030", roster_positions: ["QB", "WR", "BN", "BN"], scoring_settings: { pts: 1 } },
    state: { season: "2030", week: 15, season_type: "regular" },
    rosters: [{ roster_id: 1, players: ["fixed", "qb", "wr", "sub"] }],
    players: { fixed: { team: "PHI", full_name: "Already played" }, qb: { team: "DAL", full_name: "Bench QB" },
      wr: { team: "BUF", full_name: "Current WR" }, sub: { team: "NYG", full_name: "Eligible WR" } }
  } };
  const slotFits = (id, slot) => (["qb", "fixed"].includes(id) ? "QB" : "WR") === slot;
  const sp = { sport: "nfl", fits: slotFits, chips: () => "", groupsOf: () => [], spread: () => 1, compact: true };
  const render = () => env.DH.matchupHtml(gameCtx, sp);
  assert.match(render(), /Checking kickoff times/);
  await new Promise(resolve => setImmediate(resolve));
  // Exercise the real private-log panel and click handler with isolated local storage.
  const handlers = {};
  const stored = new Map();
  env.document = { addEventListener: (kind, fn) => { handlers[kind] = fn; } };
  env.localStorage = { getItem: k => stored.get(k), setItem: (k, v) => stored.set(k, v), removeItem: k => stored.delete(k) };
  env.setTimeout = () => 1; env.clearTimeout = () => {};
  gameCtx.el = {};
  load("js/decision-log.js");
  const changes = render();
  assert.match(changes, /Record this advice/);
  assert.equal(stored.size, 0);
  const status = { textContent: "" };
  const button = { dataset: { foDecisions: "record" }, parentElement: gameCtx.el,
    closest: () => ({ querySelector: () => status }) };
  handlers.click({ target: { closest: () => button } });
  assert.match(status.textContent, /Recorded on this device/);
  const saved = JSON.parse(stored.get("front-office.private-decisions.v1"))[0];
  assert.deepEqual(saved.fixed, [0]);
  assert.deepEqual(saved.app, ["fixed", "sub"]);
  assert.equal(stored.size, 1);
  delete gameCtx.el;

  assert.match(changes, /Eligible WR.*currently Current WR/);
  assert.match(changes, /\+6\.0 fantasy points for the full plan/);
  assert.match(changes, /<time datetime="2030-12-20T19:00:00.000Z">/);
  assert.doesNotMatch(changes, /Bench QB|Already played/);
  assert.match(env.DH.matchupHtml(gameCtx, { ...sp, compact: false }), /Eligible WR.*currently Current WR/);
  failSchedule = true;
  tick += 70_000;
  assert.match(render(), /Checking kickoff times/);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(render(), /No lineup changes suggested/);
  env.Date = Date;
  env.PROJ_NFL = projSaved;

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
  const slots = snap.league.roster_positions.filter(x => !["BN", "IR", "TAXI"].includes(x));
  const starters = slots.map((_, i) => snap.rosters[0].starters[i] || "0");
  const fixture = { roster_id: snap.rosters[0].roster_id, starters, starters_points: slots.map(() => 0), points: 0 };
  env.DH.sleeper = { get: async () => [fixture] };
  const lockCtx = { id: nba.id, data: { ...snap, players, league: { ...snap.league, status: "in_season" } }, entry: nba,
    rosterId: snap.rosters[0].roster_id, tab: "today", source: "live", store: { get: (k, d) => d, set() {} }, rerender() {} };
  const lockEl = { innerHTML: "" };
  for (let attempt = 0; attempt < 3; attempt++) {
    env.DH.sports.nba.render(lockCtx, lockEl);
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.match(lockEl.innerHTML, /Basketball: what to do in Sleeper/);
  assert.match(lockEl.innerHTML, /Sleeper score[\s\S]*You 0.0/);
  assert.match(lockEl.innerHTML, /Open Lock-In grid/);
  assert.doesNotMatch(lockEl.innerHTML, /<table class="nba-grid"|Projected finish|All slots and bench/);
  assert.doesNotMatch(lockEl.innerHTML, /Waiting for current starters/);
  env.DH.sports.nba.render({ ...lockCtx, tab: "matchup" }, lockEl);
  const full = lockEl.innerHTML;
  assert.match(full, /<h2 id="nba-grid-title">Lock-In grid<\/h2>/);
  assert.equal((full.match(/<table class="nba-grid"/g) || []).length, 1);
  assert.match(full, /Tap the score you already locked in Sleeper/);
  assert.doesNotMatch(full, /Projected finish|All slots and bench|Preview lock/);
  // Same user flow with a score to bank and a bench player to start.
  const day = new Date(today + "T12:00:00Z"), yesterday = new Date(+day - 86_400_000).toISOString().slice(0, 10);
  const tomorrow = new Date(+day + 86_400_000).toISOString().slice(0, 10);
  const earlier = new Date(+day - 2 * 86_400_000).toISOString().slice(0, 10);
  const lockId = "401", startId = "402", benchId = "403", rosterId = 1;
  const planSchedule = [
    { game_id: "earlier", week: gameWeek, date: earlier, status: "complete", home: { team: "AAA" }, away: { team: "XXX" } },
    { game_id: "past", week: gameWeek, date: yesterday, status: "complete", home: { team: "AAA" }, away: { team: "XXX" } },
    { game_id: "next", week: gameWeek, date: tomorrow, status: "pre_game", home: { team: "AAA" }, away: { team: "XXX" } },
    { game_id: "now", week: gameWeek, date: today, status: "pre_game", home: { team: "BBB" }, away: { team: "XXX" } },
  ];
  env.fetch = async url => ({ ok: true, json: async () => url.includes("/schedule/") ? planSchedule
    : url.includes("/stats/") ? [
      { player_id: lockId, game_id: "earlier", date: earlier, stats: { gp: 1, pts: 56.5 } },
      { player_id: lockId, game_id: "past", date: yesterday, stats: { gp: 1, pts: 110 } },
    ] : [] });
  env.DH.sleeper = { get: async () => [{ roster_id: rosterId, starters: [lockId, benchId], starters_points: [110, 0], points: 110 }] };
  let nbaSaved = null;
  const planCtx = { ...lockCtx, id: "789", rosterId, tab: "matchup",
    store: { get: (k, d) => nbaSaved ?? d, set: (k, v) => { nbaSaved = v; } }, data: {
    ...lockCtx.data, state: { ...snap.state, season: "2099" }, league: { roster_positions: ["G", "UTIL"], scoring_settings: { pts: 1 } },
    rosters: [{ roster_id: rosterId, players: [lockId, startId, benchId], starters: [lockId, benchId] }],
    players: { [lockId]: { full_name: "<Lock player>", team: "AAA" }, [startId]: { full_name: "Start player", team: "BBB" }, [benchId]: { full_name: "Bench player", team: "CCC" } },
  } };
  const planSp = { chips: () => "", groupsOf: () => [], fits: () => true };
  const drawPlan = (compact = false) => env.DH.lockinHtml({ ...planCtx, tab: compact ? "today" : "matchup" }, { ...planSp, compact });
  for (let n = 0; n < 3; n++) { drawPlan(); await new Promise(resolve => setImmediate(resolve)); }
  const scripted = drawPlan(true);
  assert.doesNotMatch(scripted, /First, check Sleeper|Only lock a score if Sleeper still shows the option/);
  assert.match(scripted, /These moves assume unrecorded slots are open/);
  assert.match(scripted, /If still open: Lock &lt;Lock player&gt; for 110.0/);
  assert.match(scripted, /Before his next tipoff/);
  assert.match(scripted, /Then set your starters[\s\S]*Start Start player in UTIL[\s\S]*Before tipoff/);
  assert.match(scripted, /<strong>Bench Bench player\.<\/strong>/);
  assert.doesNotMatch(scripted, /<Lock player>|<table class="nba-grid"/);
  const scoreGrid = drawPlan();
  assert.match(scoreGrid, /data-gid="past"/);
  assert.match(scoreGrid, /Today: 1 to lock · 1 lineup change/);
  assert.match(scoreGrid, /Record Sleeper lock for &lt;Lock player&gt;/);
  nbaSaved = { season: 2099, week: gameWeek, slots: { 0: { pid: lockId, pts: 56.5, gid: "earlier", date: earlier } } };
  const after = drawPlan(true);
  assert.doesNotMatch(after, /If still open: Lock|Lock finished scores first|These moves assume unrecorded slots are open/);
  assert.match(after, /Start Start player in UTIL[\s\S]*Bench Bench player/);
  const recordedGrid = drawPlan();
  assert.match(recordedGrid, /Today: 0 to lock · 1 lineup change/);
  assert.match(recordedGrid, /data-gid="earlier" aria-pressed="true"/);
  assert.match(recordedGrid, /56.5 locked/);
  assert.doesNotMatch(after + recordedGrid, /Recorded points differ|Front Office is using your recorded games/);
  const later = Date.now() + 6 * 60_000;
  env.Date = class extends Date { static now() { return later; } };
  env.fetch = async () => { throw new Error("Offline during refresh"); };
  env.DH.sleeper = { get: async () => { throw new Error("Offline during refresh"); } };
  for (let attempt = 0; attempt < 2; attempt++) {
    env.DH.sports.nba.render(lockCtx, lockEl);
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.match(lockEl.innerHTML, /Lineup advice unavailable/);
  assert.doesNotMatch(lockEl.innerHTML, /class="nba-phase"|Your next moves in Sleeper/);
  console.log("Today and Roster passed on both bundled league renderers");
}
run().catch((err) => { console.error(err); process.exitCode = 1; });
