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
  const gameDay = (g, today) => g.date === today ? "today" : dayName(g.date);
  const tip = (g, today) => `${gameDay(g, today)} ${g.home ? "vs" : "at"} ${esc(g.opp)}`;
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

  /** Locks you’ve marked for this league and week. The public feed does not include an explicit lock flag. */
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
      return '<div class="loading" role="status">Loading matchup projections…</div>';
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
      return '<div class="nba-next" role="status"><h3>Lineup advice unavailable</h3><p>Front Office is waiting for current lineup and game data. Check your lineup in Sleeper before making any changes.</p>' +
        '<button type="button" class="more" data-lockin-refresh>Refresh Sleeper data</button></div>';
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
    const slotName = i => {
      const code = slots[i], n = slots.slice(0, i + 1).filter(x => x === code).length;
      return esc(DH.fmt.slot(code)) + (slots.filter(x => x === code).length > 1 ? ` ${n}` : "");
    };
    const inferred = me.auto, recorded = Object.keys(locks).length - inferred;
    const lockSummary = `<p class="small">${inferred} inferred from Sleeper · ${recorded} recorded by you · ${me.uncertain.length} unverified</p>`;
    const record = (slot, id, points, date) => `<button type="button" class="more small-btn" data-lockin="${slot}"
      data-pid="${esc(id)}" data-pts="${points}" data-date="${esc(date)}">Already locked in Sleeper</button>`;
    const uncertainList = me.uncertain.length ? `<ul class="notes">${me.uncertain.map(u => `<li>${who(u.pid)}
      · ${slotName(u.slot)} · ${f1(u.points)} posted
      ${!ctx.teamGuessed && u.game ? record(u.slot, u.pid, u.points, u.game.date) : ""}</li>`).join("")}</ul>` : "";
    const lockState = `<details class="fold nba-lock-status" id="nba-lock-status"><summary>Check which scores are locked</summary>${lockSummary}
      <p class="small">A posted score is not necessarily locked. If Sleeper shows a score is already locked, record it here so the plan won’t suggest replacing it. This does not make a move in Sleeper.</p>
      ${uncertainList}<button type="button" class="more" data-lockin-refresh>Refresh Sleeper data</button></details>`;
    const left = (info) => (info.upcoming.length ? info.upcoming.map((g) => `${g.date === today ? "today" : dayName(g.date)} ${g.home ? "vs" : "@"} ${esc(g.opp)}`).join(", ") : "none");

    // One decision surface for Today and Lineup. Scoreboard and model details come after the plan.
    const T = P.today;
    const nLocked = Object.keys(locks).length;
    const posted = (m) => Number.isFinite(m?.points) ? f1(m.points) : "—";
    const scoreStrip = `<div class="nba-posted"><span>Week ${week} · Sleeper score</span>
      <strong>You ${posted(myM)}${oppName ? ` <span aria-hidden="true">:</span> ${posted(oppM)} ${esc(oppName)}` : ""}</strong>
      <span>${nLocked} of ${slots.length} slots identified as locked</span></div>`;
    const wp = them ? P.projected.winProb : null;
    const board = `<details class="section fold"><summary><h2>Projected finish</h2></summary>
      <p>Your projection: <strong>${f1(P.projected.total)}</strong>${them ? ` · ${esc(oppName)}: <strong>${f1(them.plan.projected.total)}</strong> · estimated win chance: <strong>${pct(wp)}</strong>` : ""}.</p>
      <p class="small muted">The model assumes unverified slots are open and forecasts future games. The Sleeper score above shows points currently posted, not the projected finish.</p></details>`;

    const curOpen = P.openIdx.map(i => me.starters[i]).filter(Boolean);
    const placedToday = new Set(Object.values(T.lineup));
    const lockNow = P.decisions.filter(d => d.rec === "lock");
    const holdNow = P.decisions.filter(d => d.rec === "hold");
    const ins = T.startNow.filter(x => !x.already);
    // Moving a starter is only relevant as part of a replacement. Never suggest a standalone bench move.
    const outs = curOpen.filter(id => T.lineup[me.starters.indexOf(id)] && !placedToday.has(id) &&
      !lockNow.some(d => d.pid === id));
    const live = id => me.ps[id]?.games.some(g => g.state === "live");
    const waitForLive = ins.some(x => live(me.starters[x.slot]) || live(x.pid)) ||
      outs.some(live) || lockNow.some(d => live(d.swapWith));
    const available = lockNow.filter(d => !waitForLive || d.moveFrom == null);
    const starts = waitForLive ? [] : ins;
    const lineupConditional = me.uncertain.length > 0 && (starts.length > 0 || available.some(d => d.moveFrom != null));
    const verifyFirst = lineupConditional || available.some(d => unknownSlots.has(d.slot));
    const nextFor = d => P.info[d.pid]?.upcoming[0];
    const lockDeadline = d => nextFor(d) ? `Before his next tipoff (${tip(nextFor(d), today)})` : "No more games for him this week";
    // The model builds the lineup assuming the locks above are made. Don’t present starts as independent commands.
    const lockItems = available.map(d => {
      const move = d.moveFrom == null ? "" : `Move from ${slotName(d.moveFrom)} to the empty ${slotName(d.lockSlot)} slot, then lock. `;
      const why = d.why === "last" ? "Keeps this score from being replaced by a lineup change."
        : d.why === "slots" ? "Banking this score makes better use of your remaining slots."
        : d.why === "cushion" ? "Close enough to your target under your lock settings."
        : "The model prefers taking these points over waiting.";
      return `<li><strong>${unknownSlots.has(d.slot) || d.moveFrom != null && lineupConditional ? "If still open: " : ""}Lock ${esc(pname(d.pid))} for ${f1(d.x)}</strong>
        <span>${move}${lockDeadline(d)}. ${why}</span></li>`;
    });
    const moveItems = starts.map(x => {
      const from = me.ps[x.pid].slot;
      const cur = me.starters[x.slot];
      const occupantLocks = available.some(d => d.pid === cur);
      const here = P.info[x.pid].todayGame;
      return `<li><strong>${from == null ? "Start" : "Move"} ${esc(pname(x.pid))} in ${slotName(x.slot)}</strong>
        <span>${from == null ? "From the bench" : `From ${slotName(from)}`}${cur && !occupantLocks ? `, replacing ${esc(pname(cur))} in this slot` : ""}. Set before tipoff (${tip(here, today)}).${injury(x.pid) ? ` Check injury status: ${esc(injury(x.pid))}.` : ""}</span></li>`;
    });
    const holdItems = holdNow.filter(d => !outs.includes(d.pid)).map(d => `<li><strong>Leave ${esc(pname(d.pid))}’s ${f1(d.x)} unlocked</strong>
      <span>${d.why === "replace" || d.instead ? "Keep this slot available for another player." : "Wait for another chance at a better score."}
      ${nextFor(d) ? `Check again after his game ${tip(nextFor(d), today)}.` : "No action now."}</span></li>`);
    const anyLive = Object.keys(me.ps).some(live);
    const alreadySet = T.startNow.filter(x => x.already).length;
    const nextDate = Object.values(P.info).flatMap(p => p.upcoming.map(g => g.date)).sort()[0];
    const state = nLocked === slots.length && slots.length ? "All slots are locked for the week."
      : waitForLive ? "Hold off on lineup moves while a player involved is in a live game."
      : anyLive ? "No lineup changes recommended now. Check back after your players’ games finish."
      : alreadySet ? "Keep your current starters. Check back after their games finish."
      : nextDate ? `No lineup changes recommended now. Check again before your next players tip off ${nextDate === today ? "today" : dayName(nextDate)}.`
      : "No upcoming games shown for your players this week.";
    const phase = (title, items, hint = "") => items.length ? `<section class="nba-phase"><h3>${title}</h3>${hint ? `<p>${hint}</p>` : ""}<ul>${items.join("")}</ul></section>` : "";
    const title = lockItems.length || moveItems.length ? "Your next moves in Sleeper" : "Your next check";
    const plan = `<div class="nba-next">
      ${scoreStrip}
      ${sp.compact ? "" : `<h2>${title}</h2>`}
      ${ctx.teamGuessed ? '<p role="status">Choose your team before using the lineup plan.</p>' : `
      ${verifyFirst ? `<aside class="nba-check-first"><strong>First, check Sleeper.</strong> ${lineupConditional ? "The lineup plan assumes unverified slots are open. If you find a score already locked, record it first so the plan updates." : "Only lock a score if Sleeper still shows the option."}</aside>` : ""}
      ${phase("Lock finished scores first", lockItems)}
      ${phase(lockItems.length ? "Then set your starters" : "Set your starters before tipoff", moveItems,
        lineupConditional ? "Only follow these moves after checking the unverified slots." : "")}
      ${waitForLive || !lockItems.length && !moveItems.length ? `<p class="nba-no-move">${state}</p>` : ""}
      ${holdItems.length ? `<details class="fold"><summary>Scores to leave unlocked (${holdItems.length})</summary><ul class="nba-hold">${holdItems.join("")}</ul></details>` : ""}
      ${lockState}`}
      <details class="fold"><summary>How Lock-In works</summary>
        <p>Only one game per starting slot counts each week. Before tipoff, put a player in your starting lineup. After he plays, you can keep that score by locking it before his next tipoff. You can’t undo a lock in Sleeper. If you never lock, his team’s last game counts, even if he doesn’t play.</p>
        <a href="https://support.sleeper.com/en/articles/6522833-lock-in-mode-details" target="_blank" rel="noopener">Sleeper’s Lock-In rules</a>
      </details>
    </div>`;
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
    if (sp.compact) return plan;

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
      if (T.lockingNow[i]) return `<tr class="locked-row"><td class="slot">${slotName(i)}</td><td class="c-who">${who(T.lockingNow[i])} <span class="tag fit">Lock in</span></td><td class="small muted c-game">Lock him first; the slot is then set</td><td class="c-tgt"></td></tr>`;
      const id = T.lineup[i], cur = me.starters[i];
      const g = id && P.info[id].todayGame;
      if (!id) return `<tr><td class="slot">${slotName(i)}</td><td class="c-who">${cur ? who(cur) : '<span class="muted">Empty</span>'}</td><td class="small muted c-game">No one who fits plays today</td><td class="c-tgt"></td></tr>`;
      const move = id === cur ? '<span class="tag fit">Set</span>' : `<span class="tag warn">Start</span>${cur ? ` <span class="small muted">over ${esc(pname(cur))}</span>` : ""}`;
      const t = T.targets[id];
      const tgt = !t ? "" : t.last ? '<span class="small">Last game: counts as is</span>'
        : `<b>${f1(t.lockAt)}+</b> <span class="small muted">${t.pReach < 0.05 ? "unlikely" : `${pct(t.pReach)} chance`} · adds ~${f1(T.tonight[id].option)}</span>`;
      return `<tr><td class="slot">${slotName(i)}</td><td class="c-who">${who(id)} ${move}</td><td class="small c-game">${g.home ? "vs" : "@"} ${esc(g.opp)}${g.proj != null ? ` · proj ${f1(g.proj)}` : ""}</td><td class="c-tgt">${t && !t.last ? '<span class="rt-label">Lock if </span>' : ""}${tgt}</td></tr>`;
    }).join("");
    const todaySec = `<details class="section fold"><summary><h2>Today’s lineup by slot</h2></summary><div class="section-head">
        <p>This shows the proposed lineup after the recommended locks. Check back after a game for a fresh recommendation; the targets here are estimates.</p></div>
      ${waitForLive ? "<p>Lineup moves are hidden while an affected player is in a live game.</p>" : lineupConditional ? "<p>Verify your open slots in Sleeper before moving anyone.</p>" : ""}
      ${waitForLive ? "" : P.openIdx.length ? `<div class="table-wrap"><table class="lineups rtable"><thead><tr><th>Slot</th><th>Start today</th><th>Game</th><th>Lock tonight if</th></tr></thead><tbody>${todayRows}</tbody></table></div>
`
        : '<div class="empty">Every slot is locked in for the week.</div>'}</details>`;

    // Slots and bench, this week
    const slotRows = slots.map((_, i) => {
      const l = locks[i];
      if (l) return `<tr class="locked-row"><td class="slot">${slotName(i)}</td><td class="c-who">${who(String(l.pid))} <span class="tag fit">Locked in</span> <span class="small muted">${l.auto ? "Inferred from scores" : "Recorded by you"}</span></td>
        <td class="small c-game">${dayName(l.date)}: <b>${f1(Number(l.pts))}</b></td><td class="num c-val"><b>${f1(Number(l.pts))}</b></td>
        <td class="c-act">${l.auto ? "" : `<button type="button" class="linklike small" data-unlockin="${i}">Remove local record</button>`}</td></tr>`;
      const id = me.starters[i];
      const info = id && P.info[id];
      return `<tr><td class="slot">${slotName(i)}</td><td class="c-who">${id ? who(id) : '<span class="muted">Empty</span>'}${unknownSlots.has(i) ? ' <span class="tag warn">Lock unverified</span>' : ""}</td>
        <td class="c-game">${info ? info.games.map((g) => chip(g, info.candidate === g)).join(" ") || '<span class="muted small">No games</span>' : ""}</td>
        <td class="num c-val"><span class="rt-label">Value </span>${info ? f1(info.value) : "–"}</td><td class="c-act"></td></tr>`;
    }).join("");
    const benchIds = Object.keys(me.ps).filter((id) => me.ps[id].slot == null && !Object.values(locks).some((l) => String(l.pid) === id));
    const benchRows = benchIds.sort((a, b) => (P.info[b] ? P.info[b].value : 0) - (P.info[a] ? P.info[a].value : 0)).map((id, k) => {
      const info = P.info[id];
      return `<tr class="bench-row${k ? "" : " first"}"><td class="slot">BN</td><td class="c-who">${who(id)}</td>
        <td class="c-game">${info.games.map((g) => chip(g, false)).join(" ") || '<span class="muted small">No games</span>'}</td><td class="num c-val"><span class="rt-label">Value </span>${f1(info.value)}</td><td class="c-act"></td></tr>`;
    }).join("");
    const slotSec = `<details class="section fold"><summary><h2>All slots and bench</h2></summary><div class="section-head">
        <p>Your Sleeper lineup slot by slot, then your bench. Value is what the player is expected to end up counting for if he gets a slot: his lockable score or, if better, what holding is worth. The projected total uses the best way to fill your open slots.</p></div>
      <div class="table-wrap"><table class="lineups lockin rtable"><thead><tr><th>Slot</th><th>Player</th><th>This week</th><th class="num">Value</th><th></th></tr></thead><tbody>${slotRows}${benchRows}</tbody></table></div></details>`;

    // Before games lock
    const notes = [];
    const hurt = P.openIdx.map((i) => T.lineup[i] || me.starters[i]).filter((id) => id && ["Questionable", "Doubtful", "GTD", "DTD"].includes(injury(id)));
    if (hurt.length) notes.push(`Check injury news before tip-off: ${hurt.map((id) => `${esc(pname(id))} (${esc(injury(id))})`).join(", ")}.`);
    const noGames = P.openIdx.map((i) => me.starters[i]).filter((id) => id && P.info[id] && !P.info[id].upcoming.length && !P.info[id].candidate);
    if (noGames.length) notes.push(`No games left this week: ${noGames.map((id) => esc(pname(id))).join(", ")}. Check whether any eligible replacements still play.`);
    if (!G) notes.push("Recent games didn't load, so the odds lean on projections only.");
    if (!wk.stats) notes.push("This week's box scores didn't load from Sleeper; finished games may be missing. Try Refresh.");

    return `<section class="card section nba-plan-card">${plan}</section>${board}${todaySec}${lockSec}${slotSec}${log()}
      ${notes.length ? `<section class="section"><div class="section-head"><h2>Before games lock</h2></div><ul class="notes">${notes.map((n) => `<li>${n}</li>`).join("")}</ul></section>` : ""}
      <p class="small muted">Games and box scores: Sleeper, live (loaded ${new Date(wk.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}). <button type="button" class="linklike" data-lockin-refresh>Refresh</button>.
      Recent game history and backup projections refresh twice a day.</p>`;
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
    if (b.dataset.lockin != null) {
      const details = ctx.el?.querySelector(".nba-lock-status");
      if (details) { details.open = true; details.querySelector("summary")?.focus(); }
    }
  });
})();
