// NBA Lock-In: a score grid on Lineup and immediate decisions on Today.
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
  const shown = () => onScreen && ["today", "matchup"].includes(onScreen.tab) && document.body.contains(onScreen.el);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && shown()) onScreen.rerender();
  });
  // Keep a second open Today tab current without waiting for a fetch or leaving the page.
  if (typeof window.addEventListener === "function") window.addEventListener("storage", e => {
    if (shown() && e.key === `dh.L.${onScreen.id}.lockins`) onScreen.rerender();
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
      const { locks, uncertain, conflicts } = window.LockIn.lockEvidence(starters.slice(0, slots.length),
        m?.starters_points || [], id => ps[id]?.games, marked);
      const plan = window.LockIn.plan({ slots, fits: sp.fits, players: ps, locks, today, cushion: sp.cushion || 0, ...extra });
      return { plan, ps, starters, locks, uncertain, conflicts };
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
    const them = oppRoster ? side(oppRoster, oppM, {}, { cushion: 0, goal: "points", opponent: true }) : null;
    const me = side(mineRoster, myM, marked, { goal: sp.goal || "win", oppTotals: them ? them.plan.projected.totals : null,
      rosterTargets: !sp.compact });
    const P = me.plan, locks = me.locks;
    const unknownSlots = new Set(me.uncertain.map(u => u.slot));

    // ---- Pieces
    const who = (id) => `<span class="pname"><strong>${esc(pname(id))}</strong> ${sp.chips(sp.groupsOf(id))}${injury(id) ? ` <span class="tag inj">${esc(injury(id))}</span>` : ""}</span>`;
    const slotName = i => {
      const code = slots[i], n = slots.slice(0, i + 1).filter(x => x === code).length;
      return esc(DH.fmt.slot(code)) + (slots.filter(x => x === code).length > 1 ? ` ${n}` : "");
    };
    const T = P.today;
    const nLocked = Object.keys(locks).length;
    const posted = (m) => Number.isFinite(m?.points) ? f1(m.points) : "—";
    const scoreStrip = `<div class="nba-posted"><span>Week ${week} · Sleeper score</span>
      <strong>You ${posted(myM)}${oppName ? ` <span aria-hidden="true">:</span> ${posted(oppM)} ${esc(oppName)}` : ""}</strong>
      <span>${nLocked} of ${slots.length} slots identified as locked</span><button type="button" class="linklike small" data-lockin-refresh>Refresh scores</button></div>`;
    const dispute = me.conflicts.length ? `<aside class="nba-check-first"><strong>Recorded points differ from Sleeper’s posted total.</strong>
      Front Office is using your recorded games: ${me.conflicts.map(c => `${esc(pname(c.pid))} ${f1(c.recorded)} (Sleeper shows ${f1(c.posted)})`).join("; ")}.
      Check the actual locks in Sleeper before following lineup advice.</aside>` : "";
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
        <span>Target ${f1(d.lockAt)} · ${move}${lockDeadline(d)}. ${why}</span></li>`;
    });
    const moveItems = starts.map(x => {
      const from = me.ps[x.pid].slot, cur = me.starters[x.slot];
      const here = P.info[x.pid].todayGame;
      const change = outs.includes(cur) ? ` <strong>Bench ${esc(pname(cur))}.</strong>`
        : cur && placedToday.has(cur) ? ` ${esc(pname(cur))} moves to another slot in this plan.` : "";
      return `<li><strong>${from == null ? "Start" : "Move"} ${esc(pname(x.pid))} in ${slotName(x.slot)}</strong>
        <span>Before tipoff (${tip(here, today)}).${change}${injury(x.pid) ? ` Check injury status: ${esc(injury(x.pid))}.` : ""}</span></li>`;
    });
    const benchReason = d => d.benchAlternative ?
      `Keeping this slot open leaves room for ${esc(pname(d.benchAlternative.pid))}’s upcoming game (${tip(d.benchAlternative.game, today)}).` :
      d.benchPressure ? "Your remaining bench games make this slot worth keeping open." :
      d.why === "replace" || d.instead ? "Keep the slot available for another player." : "Wait for another chance at a better score.";
    const holdItems = holdNow.map(d => `<li><strong>Hold ${esc(pname(d.pid))}’s ${f1(d.x)} · target ${f1(d.lockAt)}</strong>
      <span>${benchReason(d)} ${!d.benchAlternative && nextFor(d) ? `Check again after his game ${tip(nextFor(d), today)}.` : ""}</span></li>`);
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

    const plan = `<div class="nba-next">
      ${scoreStrip}
      ${dispute}
      ${ctx.teamGuessed ? '<p role="status">Choose your team before using the lineup plan.</p>' : `
      ${verifyFirst ? `<aside class="nba-check-first"><strong>First, check Sleeper.</strong> ${lineupConditional ? "The lineup plan assumes unverified slots are open. Tap any already-locked score in the Lineup grid first." : "Only lock a score if Sleeper still shows the option."}</aside>` : ""}
      ${phase("Lock finished scores first", lockItems)}
      ${phase(lockItems.length ? "Then set your starters" : "Set your starters before tipoff", moveItems,
        lineupConditional ? "Only follow these moves after checking the unverified slots." : "")}
      ${waitForLive || !lockItems.length && !moveItems.length ? `<p class="nba-no-move">${state}</p>` : ""}
      ${holdItems.length ? phase("Leave these scores unlocked", holdItems.slice(0, sp.compact ? 2 : holdItems.length),
        sp.compact && holdItems.length > 2 ? "More decisions in Lineup." : "") : ""}
      `}
    </div>`;
    const log = () => {
      if (!DH.privateDecisionPanel || ctx.teamGuessed || me.conflicts.length) return "";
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

    if (ctx.teamGuessed) return '<p>Choose your team before using the score grid.</p>';
    const playersInGrid = [
      ...slots.map((_, i) => ({ slot: i, pid: me.starters[i] })),
      ...Object.keys(me.ps).filter(id => me.ps[id].slot == null).map(pid => ({ slot: null, pid })),
    ];
    const dates = [...new Set((wk.schedule || []).map(g => g.date).filter(Boolean))].sort();
    const byPid = Object.fromEntries(P.decisions.map(d => [d.pid, d]));
    const isSameGame = (lock, g) => lock && (lock.gid != null
      ? String(lock.gid) === String(g.gid) : lock.date === g.date && Math.abs(lock.pts - g.pts) < 0.15);
    const tile = (pid, slot, g) => {
      const l = slot == null ? null : locks[slot], d = byPid[pid];
      const title = `${dayName(g.date)} ${g.home ? "vs" : "at"} ${esc(g.opp)}`;
      if (g.state === "upcoming" || g.state === "live" || g.dnp) {
        const note = g.state === "live" ? "Live" : g.dnp ? "DNP" : "Upcoming";
        return `<span class="nba-score nba-score-neutral"><small>${title}</small><span>${note}</span></span>`;
      }
      if (!Number.isFinite(g.pts)) return "";
      const selected = isSameGame(l, g), own = selected && !l.auto;
      const canRecord = slot != null && g.gid != null;
      const allowCall = !l && d?.game === g && !(waitForLive && d.moveFrom != null);
      const label = selected ? (own ? "Locked ✓" : "Likely locked")
        : allowCall ? (d.rec === "lock" ? "Lock if open" : "Hold") : slot == null ? "Bench" : "Finished";
      const kind = selected ? "recorded" : allowCall ? d.rec : "neutral";
      const content = `<small>${title}</small><strong>${f1(g.pts)}</strong><span>${label}</span>`;
      if (!canRecord) return `<span class="nba-score nba-score-${kind}">${content}</span>`;
      const action = own ? `data-unlockin="${slot}"` : `data-lockin="${slot}" data-pts="${g.pts}" data-date="${esc(g.date)}"`;
      const aria = own ? "Remove lock record for" : "Record Sleeper lock for";
      return `<button type="button" class="nba-score nba-score-${kind}" ${action} data-pid="${esc(pid)}"
        data-gid="${esc(g.gid)}" aria-pressed="${own}" aria-label="${aria} ${esc(pname(pid))}, ${title}, ${f1(g.pts)} points">${content}</button>`;
    };
    const rows = playersInGrid.map(({ slot, pid }) => {
      const info = P.info[pid], d = byPid[pid], next = P.nextTargets[pid], l = slot != null && locks[slot];
      const target = l ? `<strong>${f1(l.pts)} locked</strong>`
        : d ? `<strong>${f1(d.lockAt)}+</strong><small> for the posted game</small>`
        : next ? `<strong>${f1(next.lockAt)}+</strong><small> if started ${gameDay(next.game, today)}</small>`
        : info?.upcoming.length ? '<small>No open-slot target</small>' : "—";
      const games = pid ? me.ps[pid]?.games || [] : [];
      return `<tr role="row"><th scope="row" role="rowheader" class="nba-grid-player">${pid ? who(pid) : "Empty"} <small>${slot == null ? "Bench" : slotName(slot)}</small></th>
        ${dates.map(date => {
          const gameTiles = games.filter(g => g.date === date).map(g => tile(pid, slot, g)).join("");
          return `<td role="cell"${gameTiles ? "" : ' class="nba-grid-gap"'}>${gameTiles || '<span aria-hidden="true">·</span>'}</td>`;
        }).join("")}<td role="cell" class="nba-grid-target"><span class="nba-grid-mobile-label">Target</span>${target}</td></tr>`;
    }).join("");
    const following = [`${lockItems.length} to lock`, `${moveItems.length} lineup change${moveItems.length === 1 ? "" : "s"}`];
    return `<section class="card section nba-game-grid" aria-labelledby="nba-grid-title">
      <div class="nba-grid-head"><div><h2 id="nba-grid-title">Lock-In grid</h2><p>Tap the score you already locked in Sleeper. Tap it again to undo the record here.</p></div>
        <a class="more" href="#/${esc(ctx.id)}/today">See Today</a></div>
      ${scoreStrip}${dispute}
      <p class="small" role="status" data-nba-today-status>Today: ${following.join(" · ")}</p>
      <table class="nba-grid" role="table" aria-label="Weekly basketball scores and lock targets">
        <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Player / slot</th>${dates.map(date => `<th scope="col" role="columnheader">${dayName(date)}</th>`).join("")}<th scope="col" role="columnheader">Target</th></tr></thead>
        <tbody role="rowgroup">${rows}</tbody>
      </table>
      ${log()}
    </section>`;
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
    if (b.dataset.lockin != null) store.set(b.dataset.lockin, { pid: b.dataset.pid, pts: Number(b.dataset.pts),
      date: b.dataset.date, gid: b.dataset.gid, recordedAt: new Date().toISOString() });
    else store.set(b.dataset.unlockin, null);
    ctx.rerender();
    const score = Array.from(ctx.el.querySelectorAll("button.nba-score"))
      .find(el => el.dataset.pid === b.dataset.pid && el.dataset.gid === b.dataset.gid);
    score?.focus({ preventScroll: true });
  });
})();
