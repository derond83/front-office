// Basketball Matchup tab for Lock-In leagues: lock-or-hold calls after each game, who to start today,
// and every slot's week at a glance. The decisions come from LockIn.plan (js/lockin.js).
(function () {
  "use strict";
  const DH = window.DH;
  const { esc } = DH.fmt;
  const API = "https://api.sleeper.com";
  const cache = new Map(); // "<season>:<week>" -> { at, schedule, stats } (or a pending promise)
  let current = null;      // the ctx on screen, for the lock buttons

  const etDate = (d = new Date()) => d.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const dayName = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString([], { weekday: "short", timeZone: "UTC" });
  const f1 = (v) => (v == null ? "–" : v.toFixed(1));
  const pct = (v) => `${Math.round(v * 100)}%`;

  const STALE = 5 * 60 * 1000; // reload live data older than this when the page is shown again

  /**
   * This week's schedule, box scores and per-game projections, live from Sleeper. Kept for the page view;
   * older than STALE, the page keeps showing what it has and reloads in the background.
   */
  function weekData(season, week, rerender, force) {
    const key = `${season}:${week}`;
    const have = cache.get(key), pending = cache.get(`${key}:pending`);
    const fresh = have && Date.now() - have.at < STALE;
    if (!pending && (!have || force || !fresh)) {
      const get = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); });
      const p = Promise.all([
        get(`${API}/schedule/nba/regular/${season}`).then((s) => s.filter((g) => g.week === week)).catch(() => null),
        get(`${API}/stats/nba/${season}/${week}?season_type=regular`).catch(() => null),
        get(`${API}/projections/nba/${season}/${week}?season_type=regular`).catch(() => null),
        DH.loadScript("data/nba/games.js").catch(() => null),
      ]).then(([schedule, stats, projRows]) => {
        // Per-game projections by player, in the same shape as data/nba/proj.js.
        let projections = null;
        if (projRows && projRows.length) {
          projections = {};
          for (const r of projRows) {
            const st = r.stats || {};
            if (!st.gp) continue;
            (projections[r.player_id] = projections[r.player_id] || []).push({ d: r.date, opp: r.opponent, gid: r.game_id, s: st });
          }
        }
        const now = Date.now();
        cache.set(key, { at: now, verified: Array.isArray(schedule) && schedule.length > 0 && Array.isArray(stats), schedule: schedule || have?.schedule, stats: stats || have?.stats,
          scheduleAt: Array.isArray(schedule) ? now : have?.scheduleAt,
          statsAt: Array.isArray(stats) ? now : have?.statsAt,
          projections: projections || have?.projections });
        cache.delete(`${key}:pending`);
        rerender();
      }).catch(() => cache.delete(`${key}:pending`));
      cache.set(`${key}:pending`, p);
    }
    return have || null;
  }

  // Coming back to the tab: reload anything stale (the rerender asks for it).
  let onScreen = null;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && onScreen && ["today", "team", "matchup"].includes(onScreen.tab) && document.body.contains(onScreen.el)) onScreen.rerender();
  });

  /** Locks you've marked for this league and week (Sleeper only shows a lock once the player's next game starts). */
  const lockStore = (ctx, season, week) => {
    const saved = ctx.store.get("lockins", null);
    const mine = saved && saved.season === season && saved.week === week ? saved : { season, week, slots: {} };
    return {
      slots: mine.slots,
      set(i, v) { const s = { ...mine.slots }; if (v) s[i] = v; else delete s[i]; ctx.store.set("lockins", { season, week, slots: s }); },
    };
  };

  /**
   * sp: { chips(groups), groupsOf(id), fits(id, slot) }
   */
  DH.lockinHtml = function (ctx, sp) {
    current = ctx; onScreen = ctx;
    const proj = window.PROJ_NBA;
    if (!proj) {
      DH.loadScript("data/nba/proj.js").then(ctx.rerender, () => {});
      return '<div class="loading" role="status">Loading this week\'s projections…</div>';
    }
    const data = ctx.data, league = data.league, players = data.players || {};
    const season = Number(data.state?.season || proj.season), week = Number(data.state?.week || proj.week);
    const wk = weekData(season, week, ctx.rerender);
    if (!wk) return '<div class="loading" role="status">Loading this week\'s games from Sleeper…</div>';

    // Matchup (starters by slot, and Sleeper's running score)
    const mkey = `lockin-m:${ctx.id}:${season}:${week}`;
    const mHave = cache.get(mkey);
    if (!mHave || (Date.now() - mHave.at > STALE && !cache.get(`${mkey}:pending`))) {
      if (!mHave) cache.set(mkey, { at: 0, list: (data.matchups && data.matchups.week === week ? data.matchups.teams : null) || [] });
      cache.set(`${mkey}:pending`, true);
      DH.sleeper.get(`/league/${ctx.id}/matchups/${week}`)
        .then((m) => { cache.set(mkey, { at: Date.now(), list: m || [] }); ctx.rerender(); })
        .catch(() => {}).finally(() => cache.delete(`${mkey}:pending`));
    }
    const matchups = (cache.get(mkey) || {}).list || [];
    const slots = (league.roster_positions || []).filter((s) => !["BN", "IR", "TAXI"].includes(s));
    const scoring = league.scoring_settings || {};
    const score = (stats) => window.LineupEngine.score(stats, scoring);
    const today = etDate();
    const pname = (id) => (players[id] && players[id].full_name) || `Player ${id}`;
    const injury = (id) => (players[id] && players[id].injury_status) || null;

    // ---- Per-player week: schedule + box scores + per-game projections; recent games for the odds.
    const G = window.NBA_GAMES;
    const histOf = (id) => (G && G.players[id] ? G.players[id].map((g) => ({ d: g[0], pts: score(Object.fromEntries(G.keys.map((k, i) => [k, g[3 + i]]))) })) : []);
    const statRows = {};
    for (const r of wk.stats || []) (statRows[r.player_id] = statRows[r.player_id] || []).push(r);
    const teamGames = {};
    for (const g of wk.schedule || []) {
      if (g.status === "postponed" || g.status === "canceled") continue;
      for (const [side, other, home] of [[g.home, g.away, true], [g.away, g.home, false]]) {
        (teamGames[side.team] = teamGames[side.team] || []).push({ date: g.date, gid: g.game_id, opp: other.team, home, status: g.status });
      }
    }
    for (const list of Object.values(teamGames)) list.sort((a, b) => a.date.localeCompare(b.date));
    // Live projections when Sleeper answered (they follow the week rollover); else the twice-daily copy.
    const projGames = (id) => (wk.projections ? wk.projections[id] || [] : (Number(proj.season) === season && Number(proj.week) === week ? proj.players[id]?.gm : null) || []);

    function weekOf(id) {
      const team = players[id] && players[id].team;
      const rows = statRows[id] || [];
      return (teamGames[team] || []).map((g) => {
        const row = rows.find((r) => r.game_id && g.gid ? String(r.game_id) === String(g.gid) : r.date === g.date);
        const st = row && row.stats;
        const played = st && (st.gp || st.sp);
        const pg = projGames(id).find((x) => x.gid && g.gid ? String(x.gid) === String(g.gid) : x.d === g.date);
        // Finished, under way (started, or box score already coming in), or still to come.
        const state = g.status === "complete" ? "done" : g.status === "pre_game" && !played ? "upcoming" : "live";
        return { ...g, state, pts: state === "done" || (state === "live" && played) ? (played ? score(st) : 0) : null, dnp: state === "done" && !played, proj: pg ? score(pg.s) : null };
      });
    }
    const active = (r) => { const out = new Set([...(r.reserve || []), ...(r.taxi || [])].map(String)); return (r.players || []).map(String).filter((id) => !out.has(id)); };

    function side(roster, m, marked, extra = {}) {
      const starters = ((m && m.starters) || roster.starters || []).map((x) => (x && x !== "0" ? String(x) : null));
      const ps = {};
      for (const id of active(roster)) {
        const games = weekOf(id);
        const thisWeek = games.filter((g) => g.state === "done" && !g.dnp).slice().reverse().map((g) => g.pts);
        const older = histOf(id).filter((h) => !games.some((g) => g.date === h.d)).map((h) => h.pts);
        const idx = starters.indexOf(id);
        if (idx >= 0) {
          const credited = window.LockIn.creditedGame(games, m?.starters_points?.[idx]);
          if (credited) credited.lineupEligible = true;
        }
        ps[id] = { hist: thisWeek.concat(older), games, injury: injury(id), slot: idx >= 0 && idx < slots.length ? idx : null };
      }
      const { locks, inferred, uncertain } = window.LockIn.lockEvidence(starters.slice(0, slots.length),
        m?.starters_points || [], id => ps[id]?.games, marked);
      const plan = window.LockIn.plan({ slots, fits: sp.fits, players: ps, locks, today, cushion: sp.cushion || 0, ...extra });
      return { plan, ps, starters, locks, auto: Object.keys(inferred).length, uncertain };
    }

    const mineRoster = data.rosters.find((r) => String(r.roster_id) === String(ctx.rosterId));
    const myM = matchups.find((m) => String(m.roster_id) === String(ctx.rosterId));
    const oppM = myM && myM.matchup_id != null ? matchups.find((m) => m.matchup_id === myM.matchup_id && String(m.roster_id) !== String(ctx.rosterId)) : null;
    const oppRoster = oppM ? data.rosters.find((r) => r.roster_id === oppM.roster_id) : null;
    const oppName = oppRoster ? DH.teamName(data, oppRoster.roster_id) : null;
    const fresh = (at) => Number.isFinite(at) && at > 0 && Date.now() - at <= STALE;
    if (!mineRoster || !myM || myM.starters?.length !== slots.length || myM.starters_points?.length !== slots.length ||
      !fresh(cache.get(mkey)?.at) || !fresh(wk.scheduleAt) || !fresh(wk.statsAt) || !wk.schedule?.length) {
      return '<p class="muted">Waiting for current starters, games, or box scores. No Lock-In advice until the feeds are current.</p>' +
        '<button type="button" class="more" data-lockin-refresh>Refresh Sleeper data</button>';
    }
    const store = lockStore(ctx, season, week);
    // A marked lock whose player has left the roster no longer applies.
    const marked = Object.fromEntries(Object.entries(store.slots).filter(([, l]) => mineRoster.players.map(String).includes(String(l.pid))));
    // Their week first: your targets aim to beat it (Settings > Lock strategy).
    const them = oppRoster ? side(oppRoster, oppM, {}, { cushion: 0, goal: "points" }) : null;
    const me = side(mineRoster, myM, marked, { goal: sp.goal || "win", oppTotals: them ? them.plan.projected.totals : null });
    const P = me.plan, locks = me.locks;
    const unknownSlots = new Set(me.uncertain.map(u => u.slot));

    // ---- Pieces
    const chip = (g, mark) => {
      const where = `${g.home ? "vs" : "@"} ${esc(g.opp)}`;
      if (g.state === "done") return `<span class="gchip done${mark ? " cand" : ""}" title="${esc(g.date)}">${dayName(g.date)} ${where} <b>${g.dnp ? "DNP" : f1(g.pts)}</b></span>`;
      if (g.state === "live") return `<span class="gchip live">${dayName(g.date)} ${where} <b>live</b></span>`;
      return `<span class="gchip${g.date === today ? " today" : ""}">${g.date === today ? "Today" : dayName(g.date)} ${where}</span>`;
    };
    const who = (id) => `<span class="pname"><strong>${esc(pname(id))}</strong> ${sp.chips(sp.groupsOf(id))}${injury(id) ? ` <span class="tag inj">${esc(injury(id))}</span>` : ""}</span>`;
    const lockSummary = `<p class="small"><strong>${me.auto} inferred from Sleeper · ${Object.keys(locks).length - me.auto} recorded by you · ${me.uncertain.length} unverified</strong></p>`;
    const record = (slot, id, points, date) => `<button type="button" class="more small-btn" data-lockin="${slot}"
      data-pid="${esc(id)}" data-pts="${points}" data-date="${esc(date)}" title="Record a lock you already made in Sleeper">Record lock</button>`;
    const uncertainList = me.uncertain.length ? `<ul class="notes">${me.uncertain.map(u => `<li>${who(u.pid)}
      · ${esc(DH.fmt.slot(slots[u.slot]))} · ${f1(u.points)} posted · <strong>Check lock in Sleeper</strong>
      ${!ctx.teamGuessed && u.game ? record(u.slot, u.pid, u.points, u.game.date) : ""}</li>`).join("")}</ul>` : "";
    const lockState = `<section class="card section nba-lock-status"><h2>Lock status</h2>${lockSummary}
      <p class="small muted">Sleeper sends starter points, not a lock flag. A posted score can still be open. Record a lock only after confirming it in Sleeper. This does not change your Sleeper lineup.</p>
      ${uncertainList}<button type="button" class="more" data-lockin-refresh>Refresh Sleeper data</button></section>`;
    const left = (info) => (info.upcoming.length ? info.upcoming.map((g) => `${g.date === today ? "today" : dayName(g.date)} ${g.home ? "vs" : "@"} ${esc(g.opp)}`).join(", ") : "none");

    // Scoreboard
    const wp = them ? P.projected.winProb : null;
    const nLocked = Object.keys(locks).length;
    const board = `<section class="card section scoreboard">
      <div class="section-head"><h2>Week ${week}${oppName ? ` · vs ${esc(oppName)}` : ""}</h2>
        <p>Lock-In scoring: each starting slot counts one game this week. You lock a starter's game after it ends, before his next one tips off; a slot left open counts its last game, even a zero. Projected finals assume unverified slots are open and both teams lock well from here.</p></div>
      <div class="sb-row">
        <div class="sb-side"><span class="eyebrow">You · projected</span><span class="big">${f1(P.projected.total)}</span>
          <span class="small muted">${nLocked} of ${slots.length} locks identified (${f1(P.lockedPts)})${myM && myM.points ? ` · Sleeper: ${f1(myM.points)}` : ""}</span></div>
        ${them ? `<div class="sb-mid"><span class="eyebrow">Win chance</span><span class="big">${pct(wp)}</span>
          <div class="wp" role="img" aria-label="Win chance ${pct(wp)}"><i style="width:${(wp * 100).toFixed(0)}%"></i></div></div>
        <div class="sb-side right"><span class="eyebrow">${esc(oppName)} · projected</span><span class="big">${f1(them.plan.projected.total)}</span>
          <span class="small muted">${Object.keys(them.locks).length} of ${slots.length} slots locked (${f1(them.plan.lockedPts)})${oppM && oppM.points ? ` · Sleeper: ${f1(oppM.points)}` : ""}</span></div>`
        : `<div class="sb-side"><span class="muted">${matchups.length ? "No opponent this week." : "This week's matchups aren't set in Sleeper yet."}</span></div>`}
      </div></section>`;

    // ---- Today's checklist: what to do in Sleeper now.
    const T = P.today;
    const curOpen = P.openIdx.map((i) => me.starters[i]).filter(Boolean);
    const placedToday = new Set(Object.values(T.lineup));
    const lockNow = P.decisions.filter((d) => d.rec === "lock");
    const holdNow = P.decisions.filter((d) => d.rec === "hold");
    const ins = T.startNow.filter((x) => !x.already);
    // No standalone bench advice. Only move a starter if the plan puts someone else in his slot.
    const outs = curOpen.filter((id) => {
      const i = me.starters.indexOf(id);
      return T.lineup[i] && !placedToday.has(id) && !lockNow.some(d => d.pid === id);
    });
    const live = id => me.ps[id]?.games.some(g => g.state === "live");
    const waitForLive = ins.some(x => live(me.starters[x.slot]) || live(x.pid)) ||
      outs.some(live) || lockNow.some(d => live(d.swapWith));
    const reordered = lockNow.some(d => d.moveFrom != null);
    const lineupConditional = (ins.length > 0 || outs.length > 0 || reordered) && me.uncertain.length > 0;
    const prelim = `<p class="small muted"><strong>Check Sleeper first.</strong> This plan assumes unverified slots are open.</p>`;
    const waitNote = '<p class="small muted">A player affected by this plan is in a live game. No lineup moves shown until it ends.</p>';
    const todo = [];
    const moveNote = (d) => d.moveFrom == null || slots[d.moveFrom] === slots[d.lockSlot] ? "" : ` <span class="small"><strong>Move him from ${esc(DH.fmt.slot(slots[d.moveFrom]))} to ${esc(DH.fmt.slot(slots[d.lockSlot]))} first</strong>, then lock, so ${esc(DH.fmt.slot(slots[d.moveFrom]))} stays open.</span>`;
    for (const d of lockNow.filter(d => !waitForLive || d.moveFrom == null)) todo.push(`<li class="todo todo-lock"><span class="rec rec-lock">If open: lock</span><span class="todo-body">${who(d.pid)} <span class="small muted">${esc(DH.fmt.slot(slots[d.lockSlot]))}</span>
      <span class="small">${f1(d.x)}${d.why === "last" ? " · no games left" : ` vs target ${f1(d.target)}`}</span> <span class="small muted">Lock in Sleeper before changing the lineup.</span>${moveNote(d)}</span></li>`);
    for (const x of (waitForLive ? [] : ins)) {
      const from = me.ps[x.pid].slot == null ? "from the bench" : `from ${esc(DH.fmt.slot(slots[me.ps[x.pid].slot]))}`;
      const g = P.info[x.pid].todayGame;
      todo.push(`<li class="todo"><span class="rec rec-start">Start</span><span class="todo-body">${who(x.pid)} <span class="small muted">at ${esc(DH.fmt.slot(slots[x.slot]))}, ${from}</span>
        <span class="small">${g.home ? "vs" : "@"} ${esc(g.opp)} today · set before tipoff</span></span></li>`);
    }
    for (const id of (waitForLive ? [] : outs)) {
      const d = holdNow.find((x) => x.pid === id);
      const plays = P.info[id] && P.info[id].todayGame;
      const tn = T.tonight[id];
      const reason = !plays ? "no game today"
        : tn && !tn.last ? `plays today, but adds only ~${f1(tn.option)} tonight (target ${f1(tn.target)}, ${tn.left} more game${tn.left === 1 ? "" : "s"}); others add more`
        : "plays today, but the others' games tonight matter more";
      const why = d ? `don't lock ${f1(d.x)} (target ${f1(d.target)})${d.why === "replace" ? ", no games left" : ""}; ${reason}` : reason;
      todo.push(`<li class="todo"><span class="rec rec-sit">Bench</span><span class="todo-body">${who(id)} <span class="small muted">${why}</span></span></li>`);
    }
    for (const d of holdNow.filter((x) => !outs.includes(x.pid))) todo.push(`<li class="todo"><span class="rec rec-hold">Hold</span><span class="todo-body">${who(d.pid)} <span class="small muted">${esc(DH.fmt.slot(slots[d.slot]))}</span>
      <span class="small">${f1(d.x)} vs target ${f1(d.target)} · ${d.left} game${d.left === 1 ? "" : "s"} left</span></span></li>`);
    const log = () => {
      if (!DH.privateDecisionPanel || ctx.teamGuessed) return "";
      const retrieved = cache.get(mkey)?.at || 0;
      const checkedAt = Math.min(wk.at, retrieved);
      const verified = wk.verified && myM && checkedAt > 0 && Date.now() - checkedAt < 60000;
      const decisions = verified ? P.decisions.flatMap(d => {
        const info = P.info[d.pid];
        const next = info.upcoming[0];
        if (!d.game.gid || !next?.gid || !Number.isFinite(info.means[0])) return [];
        return [{ pid: d.pid, game: d.game.gid, nextGame: next.gid, slot: d.slot, points: d.x, target: d.target, nextExpected: info.means[0],
          app: d.rec, baseline: d.x >= info.means[0] ? "lock" : "hold",
          isolated: P.openIdx.length === 1 && info.upcoming.length === 1 && d.lockSlot === d.slot }];
      }) : [];
      return DH.privateDecisionPanel(ctx, decisions.length ? { sport: "nba", season, week, checkedAt, decisions } : null);
    };
    if (sp.compact) {
      const head = lockSummary + (lineupConditional ? prelim : "") + (waitForLive ? waitNote : "");
      if (!todo.length) return head + (waitForLive ? "" : "<p>No lineup or Lock-In change recommended right now.</p>") + log();
      return head + `<ol class="todos action-locks">${todo.slice(0, 3).join("")}</ol>
        <p class="small muted">${todo.length > 3 ? `${todo.length - 3} more in the full matchup. ` : ""}Open Lineup for slot-by-slot lock status.</p>` + log();
    }
    const checklist = `<section class="card section checklist"><div class="section-head"><h2>Today's checklist · ${dayName(today)}</h2>
        <p>Do these in Sleeper, in this order: locks first, then lineup moves. A starter's lock target is the score where locking him now ${P.goal === "win" ? "wins this matchup at least as often as holding his slot open (when the matchup isn't already decided either way; then it's the score worth the most points)" : "is worth as many points to your week as holding his slot open"}${sp.cushion ? `; you lock anything within ${f1(sp.cushion)} points of it` : ""}. Targets are recalculated each time you open this page, as games finish and slots fill.</p></div>
      ${lineupConditional ? prelim : ""}${waitForLive ? waitNote : ""}
      ${todo.length ? `<ol class="todos">${todo.join("")}</ol>` : waitForLive ? "" : '<div class="empty">No lineup change recommended right now.</div>'}
      ${T.benchPlaying.length ? `<p class="small muted">Also playing today, with no open slot: ${T.benchPlaying.map((id) => esc(pname(id))).join(", ")}.</p>` : ""}</section>`;

    // Lock or hold
    const decisions = P.decisions.filter(d => !waitForLive || d.moveFrom == null).map((d) => {
      const info = P.info[d.pid];
      const g = d.game;
      const why = d.why === "last" ? "No games left this week, so this is his score either way. Lock it so a later lineup move can't replace it."
        : d.why === "replace" ? `No games left, but ${f1(d.x)} is low for this slot: ${d.instead ? `${esc(pname(d.instead))} still plays and` : "someone who still plays"} is expected to beat it here. Don't lock; give him the slot.`
        : d.why === "slots" && d.rec === "hold" ? `On his own this is a lock, but locking would use up a slot ${d.instead ? `${esc(pname(d.instead))} is expected to fill for more` : "your other players are expected to fill for more"} later this week. Hold, and start him there when he plays.`
        : d.why === "slots" ? `Holding would usually pay off for him, but your open slots are filling up: banking ${f1(d.x)} now is worth more to the team.`
        : d.why === "cushion" ? `Just under the target of ${f1(d.target)}, but within your ${f1(sp.cushion)}-point cushion, so lock.`
        : d.rec === "lock" ? `He beat ${f1(d.x)} in only ${d.beatHist} of his last ${d.nHist} games; holding is worth about ${f1(d.hold)}.`
        : `He beat ${f1(d.x)} in ${d.beatHist} of his last ${d.nHist} games and has ${d.left} more this week; holding is worth about ${f1(d.hold)}.`;
      return `<li class="decision dec-${d.rec}">
        <div class="dec-main"><span class="rec rec-${d.rec}">${d.rec === "lock" ? "Lock" : "Hold"}</span>
          <div class="dec-text"><div>${who(d.pid)} <span class="muted small">${esc(DH.fmt.slot(slots[d.slot]))}</span></div>
          <div class="small">Scored <strong>${f1(d.x)}</strong>${d.why === "last" ? "" : ` (lock target ${f1(d.target)})`} ${dayName(g.date)} ${g.home ? "vs" : "@"} ${esc(g.opp)} · games left: ${left(info)}${d.left ? ` · ${pct(d.pBeat)} chance a later game beats it` : ""}</div>
          <div class="small muted">${why}${d.rec === "lock" && d.moveFrom != null ? ` Lock him at ${esc(DH.fmt.slot(slots[d.lockSlot]))}, not ${esc(DH.fmt.slot(slots[d.moveFrom]))}: ${esc(DH.fmt.slot(slots[d.moveFrom]))} can take more of your players.` : ""}</div></div></div>
        <span class="small muted">Only if open in Sleeper</span>
      </li>`;
    }).join("");
    const benchScored = Object.values(P.info).filter((i) => i.candidate && (i.slot == null)).map((i) => i.pid);
    const lockSec = `<details class="section fold"${P.decisions.length ? "" : " hidden"}><summary><h2>Why: the lock calls in detail</h2></summary>
        <p class="small muted">Starters with a finished game you can still lock. The odds come from his last ${window.LockIn.DEFAULTS.nHist} games, adjusted for each remaining matchup's projection and his injury status; the call also weighs what your other players could still put in that slot. Check Lock status before moving or locking a player.</p>
      ${decisions ? `<ol class="decisions">${decisions}</ol>` : '<div class="empty">Nothing to decide right now: none of your starters has a finished game waiting.</div>'}
      ${benchScored.length ? `<p class="small muted">Played on your bench, so it can't be locked: ${benchScored.map((id) => esc(pname(id))).join(", ")}.</p>` : ""}</details>`;

    // Today's lineup, with tonight's lock targets
    const todayRows = P.openIdx.map((i) => {
      if (T.lockingNow[i]) return `<tr class="locked-row"><td class="slot">${esc(DH.fmt.slot(slots[i]))}</td><td class="c-who">${who(T.lockingNow[i])} <span class="tag fit">Lock in</span></td><td class="small muted c-game">Lock him first; the slot is then set</td><td class="c-tgt"></td></tr>`;
      const id = T.lineup[i], cur = me.starters[i];
      const g = id && P.info[id].todayGame;
      if (!id) return `<tr><td class="slot">${esc(DH.fmt.slot(slots[i]))}</td><td class="c-who">${cur ? who(cur) : '<span class="muted">Empty</span>'}</td><td class="small muted c-game">No one who fits plays today</td><td class="c-tgt"></td></tr>`;
      const move = id === cur ? '<span class="tag fit">Set</span>' : `<span class="tag warn">Start</span>${cur ? ` <span class="small muted">over ${esc(pname(cur))}</span>` : ""}`;
      const t = T.targets[id];
      const tgt = !t ? "" : t.last ? '<span class="small">Last game: counts as is</span>'
        : `<b>${f1(t.lockAt)}+</b> <span class="small muted">${t.pReach < 0.05 ? "unlikely" : `${pct(t.pReach)} chance`} · adds ~${f1(T.tonight[id].option)}</span>`;
      return `<tr><td class="slot">${esc(DH.fmt.slot(slots[i]))}</td><td class="c-who">${who(id)} ${move}</td><td class="small c-game">${g.home ? "vs" : "@"} ${esc(g.opp)}${g.proj != null ? ` · proj ${f1(g.proj)}` : ""}</td><td class="c-tgt">${t && !t.last ? '<span class="rt-label">Lock if </span>' : ""}${tgt}</td></tr>`;
    }).join("");
    const todaySec = `<section class="section"><div class="section-head"><h2>Today's lineup · ${dayName(today)}</h2>
        <p>After the locks, every open slot should have someone playing today: a game only counts if he started it. When more of your players play today than you have open slots, the ones whose game today could matter most get the slots. "Lock tonight if" is his target for tonight's game (check back after it and lock if he reached it); "adds" is what starting him tonight is worth to your week, which is how tonight's slots are handed out.</p></div>
      ${waitForLive ? waitNote : lineupConditional ? prelim : ""}
      ${waitForLive ? "" : P.openIdx.length ? `<div class="table-wrap"><table class="lineups rtable"><thead><tr><th>Slot</th><th>Start today</th><th>Game</th><th>Lock tonight if</th></tr></thead><tbody>${todayRows}</tbody></table></div>
`
        : '<div class="empty">Every slot is locked in for the week.</div>'}</section>`;

    // Slots and bench, this week
    const slotRows = slots.map((s, i) => {
      const l = locks[i];
      if (l) return `<tr class="locked-row"><td class="slot">${esc(DH.fmt.slot(s))}</td><td class="c-who">${who(String(l.pid))} <span class="tag fit">Locked in</span> <span class="small muted">${l.auto ? "Inferred from scores" : "Recorded by you"}</span></td>
        <td class="small c-game">${dayName(l.date)}: <b>${f1(Number(l.pts))}</b></td><td class="num c-val"><b>${f1(Number(l.pts))}</b></td>
        <td class="c-act">${l.auto ? "" : `<button type="button" class="linklike small" data-unlockin="${i}">Undo</button>`}</td></tr>`;
      const id = me.starters[i];
      const info = id && P.info[id];
      return `<tr><td class="slot">${esc(DH.fmt.slot(s))}</td><td class="c-who">${id ? who(id) : '<span class="muted">Empty</span>'}${unknownSlots.has(i) ? ' <span class="tag warn">Lock unverified</span>' : ""}</td>
        <td class="c-game">${info ? info.games.map((g) => chip(g, info.candidate === g)).join(" ") || '<span class="muted small">No games</span>' : ""}</td>
        <td class="num c-val"><span class="rt-label">Value </span>${info ? f1(info.value) : "–"}</td><td class="c-act"></td></tr>`;
    }).join("");
    const benchIds = Object.keys(me.ps).filter((id) => me.ps[id].slot == null && !Object.values(locks).some((l) => String(l.pid) === id));
    const benchRows = benchIds.sort((a, b) => (P.info[b] ? P.info[b].value : 0) - (P.info[a] ? P.info[a].value : 0)).map((id, k) => {
      const info = P.info[id];
      return `<tr class="bench-row${k ? "" : " first"}"><td class="slot">BN</td><td class="c-who">${who(id)}</td>
        <td class="c-game">${info.games.map((g) => chip(g, false)).join(" ") || '<span class="muted small">No games</span>'}</td><td class="num c-val"><span class="rt-label">Value </span>${f1(info.value)}</td><td class="c-act"></td></tr>`;
    }).join("");
    const slotSec = `<section class="section"><div class="section-head"><h2>Your week</h2>
        <p>Your Sleeper lineup slot by slot, then your bench. Value is what the player is expected to end up counting for if he gets a slot: his lockable score or, if better, what holding is worth. The projected total uses the best way to fill your open slots.</p></div>
      <div class="table-wrap"><table class="lineups lockin rtable"><thead><tr><th>Slot</th><th>Player</th><th>This week</th><th class="num">Value</th><th></th></tr></thead><tbody>${slotRows}${benchRows}</tbody></table></div></section>`;

    // Before games lock
    const notes = [];
    const hurt = P.openIdx.map((i) => T.lineup[i] || me.starters[i]).filter((id) => id && ["Questionable", "Doubtful", "GTD", "DTD"].includes(injury(id)));
    if (hurt.length) notes.push(`Check injury news before tip-off: ${hurt.map((id) => `${esc(pname(id))} (${esc(injury(id))})`).join(", ")}.`);
    const noGames = P.openIdx.map((i) => me.starters[i]).filter((id) => id && P.info[id] && !P.info[id].upcoming.length && !P.info[id].candidate);
    if (noGames.length) notes.push(`No games left this week: ${noGames.map((id) => esc(pname(id))).join(", ")}. Their slots need someone else.`);
    if (!G) notes.push("Recent games didn't load, so the odds lean on projections only.");
    if (!wk.stats) notes.push("This week's box scores didn't load from Sleeper; finished games may be missing. Try Refresh.");

    return `${lockState}${board}${checklist}${log()}${todaySec}${lockSec}${slotSec}
      ${notes.length ? `<section class="section"><div class="section-head"><h2>Before games lock</h2></div><ul class="notes">${notes.map((n) => `<li>${n}</li>`).join("")}</ul></section>` : ""}
      <p class="small muted">Games and box scores: Sleeper, live (loaded ${new Date(wk.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}). <button type="button" class="linklike" data-lockin-refresh>Refresh</button>.
      Recent games and projections refresh twice a day. Lock-In format details: <a href="https://support.sleeper.com/en/articles/4644860-league-formats-game-modes" target="_blank" rel="noopener">Sleeper help</a>.</p>`;
  };

  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-lockin], [data-unlockin], [data-lockin-refresh]");
    if (!b || !current || !current.el?.contains(b)) return;
    const proj = window.PROJ_NBA, ctx = current;
    const season = Number(ctx.data.state?.season || proj.season), week = Number(ctx.data.state?.week || proj.week);
    const store = lockStore(ctx, season, week);
    if (b.hasAttribute("data-lockin-refresh")) {
      const m = cache.get(`lockin-m:${ctx.id}:${season}:${week}`); if (m) m.at = 0;
      weekData(season, week, ctx.rerender, true); ctx.rerender(); return;
    }
    if (ctx.teamGuessed) return;
    if (b.dataset.lockin != null) store.set(b.dataset.lockin, { pid: b.dataset.pid, pts: Number(b.dataset.pts), date: b.dataset.date });
    else store.set(b.dataset.unlockin, null);
    ctx.rerender();
  });
})();
