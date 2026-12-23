// Shared helpers for the app shell and the sport views. No league logic here.
(function (root) {
  "use strict";
  const DH = (root.DH = root.DH || {});
  DH.sports = DH.sports || {};

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ordinal = (n) => n + (["th", "st", "nd", "rd"][((n % 100) - 20) % 10] || ["th", "st", "nd", "rd"][n % 100] || "th");
  const int = (v) => Math.round(v).toLocaleString();
  const pct = (v) => (v == null ? "–" : `${Math.round(v * 100)}%`);
  // Sleeper slot ids as shown in the app: IDP_FLEX -> IDP FLEX.
  const slotLabel = (s) => String(s == null ? "" : s).replace(/_/g, " ");
  DH.fmt = { esc, ordinal, int, pct, slot: slotLabel };

  // ---------- Storage ----------
  // Everything lives under "dh."; per-league settings under "dh.L.<league id>.".
  const raw = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* storage blocked */ } if (DH.sync) DH.sync.touch(k); },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* storage blocked */ } if (DH.sync) DH.sync.touch(k); },
  };
  const getJSON = (k, fallback) => { try { const v = JSON.parse(raw.get(k)); return v ?? fallback; } catch (e) { return fallback; } };
  const setJSON = (k, v) => raw.set(k, JSON.stringify(v));
  DH.store = {
    get: (k, fallback) => getJSON("dh." + k, fallback),
    set: (k, v) => setJSON("dh." + k, v),
    del: (k) => raw.del("dh." + k),
    league(id) {
      const p = `dh.L.${id}.`;
      return { get: (k, fallback) => getJSON(p + k, fallback), set: (k, v) => setJSON(p + k, v) };
    },
    // Move one league's settings to a new id (a league renewed for a new season).
    moveLeague(from, to) {
      for (const k of ["team", "locked", "options", "matchupView"]) {
        const v = raw.get(`dh.L.${from}.${k}`);
        if (v != null && raw.get(`dh.L.${to}.${k}`) == null) raw.set(`dh.L.${to}.${k}`, v);
      }
    },
  };

  // Settings saved by the two single-league pages this app replaces (same github.io origin).
  DH.migrateOldSettings = function () {
    if (raw.get("dh.migrated")) return;
    const football = "1312071895943745536", basketball = "1344379308411469824";
    const team = raw.get("dynasty-helper.team");
    if (team) setJSON(`dh.L.${football}.team`, team);
    const locked = getJSON("dynasty-helper.locked", null);
    if (locked) setJSON(`dh.L.${football}.locked`, locked);
    const opts = getJSON("dynasty-helper.options", null);
    if (opts) { delete opts.idpFloor; setJSON(`dh.L.${football}.options`, opts); }
    const bTeam = raw.get("assoc-waivers.team");
    if (bTeam) setJSON(`dh.L.${basketball}.team`, bTeam);
    const bLocked = getJSON("assoc-waivers.locked", null);
    if (bLocked) setJSON(`dh.L.${basketball}.locked`, bLocked);
    raw.set("dh.migrated", "1");
  };

  // ---------- Scripts ----------
  // The deploy stamps the commit into index.html; adding it to every file the app loads means a new
  // deploy gets new addresses, so browsers can't keep serving an older copy of one file.
  const meta = typeof document !== "undefined" && document.querySelector('meta[name="app-version"]');
  DH.version = meta && !/^__/.test(meta.content) ? meta.content : "dev";
  const loaded = new Map();
  DH.loadScript = function (src) {
    if (!loaded.has(src)) {
      loaded.set(src, new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = DH.version === "dev" ? src : `${src}?v=${DH.version}`;
        s.onload = () => resolve();
        s.onerror = () => { loaded.delete(src); reject(new Error(`Couldn't load ${src}`)); };
        document.head.appendChild(s);
      }));
    }
    return loaded.get(src);
  };

  // ---------- Shared page pieces ----------
  const LEAGUE_TYPES = { 0: "redraft", 1: "keeper", 2: "dynasty", 3: "guillotine" };
  DH.leagueType = (league) => LEAGUE_TYPES[(league.settings || {}).type] || "other";

  DH.teamName = function (data, rosterId) {
    const r = data.rosters.find((x) => String(x.roster_id) === String(rosterId));
    const u = r && data.users.find((x) => x.user_id === r.owner_id);
    if (!u) return `Team ${rosterId}`;
    return (u.team_name || (u.metadata && u.metadata.team_name) || u.display_name || `Team ${rosterId}`).trim();
  };
  DH.ownerName = function (data, rosterId) {
    const r = data.rosters.find((x) => String(x.roster_id) === String(rosterId));
    const u = r && data.users.find((x) => x.user_id === r.owner_id);
    return u ? u.display_name : "";
  };

  /** League title block: meta line, name, extra controls (left of the team picker), team picker. */
  /** Options for the team picker, sorted by team name. */
  DH.teamOptions = function (data, selected) {
    return data.rosters.slice()
      .sort((a, b) => DH.teamName(data, a.roster_id).localeCompare(DH.teamName(data, b.roster_id)))
      .map((r) => {
        const t = DH.teamName(data, r.roster_id), o = DH.ownerName(data, r.roster_id);
        return `<option value="${r.roster_id}"${String(r.roster_id) === String(selected) ? " selected" : ""}>${esc(t)}${o && o !== t ? " · " + esc(o) : ""}</option>`;
      }).join("");
  };

  /** League title block: meta line, name, and your team (changed on the Settings tab). */
  DH.leagueHead = function (ctx, { meta }) {
    const data = ctx.data;
    const team = DH.teamName(data, ctx.rosterId), owner = DH.ownerName(data, ctx.rosterId);
    return `<header class="top">
      <div class="brand">
        <span class="eyebrow">${esc(meta)}</span>
        <h1>${esc(data.league.name)}</h1>
      </div>
      <div class="whoami">
        <span class="eyebrow">Your team</span>
        <span class="team-name">${esc(team)}${owner && owner !== team ? ` <span class="muted">· ${esc(owner)}</span>` : ""}</span>
        <a class="settings-link" href="#/${esc(ctx.id)}/settings"${ctx.tab === "settings" ? ' aria-current="page"' : ""}>${DH.icon("gear")}<span>Settings</span></a>
      </div>
    </header>
    ${ctx.tab !== "today" && !ctx.teamGuessed && !DH.store.get("tipSettings", false) ? `<div class="banner tip" role="note"><span><strong>Tip:</strong> <a href="#/${esc(ctx.id)}/settings">Settings</a> (the gear under your team name) is where you protect players you would not trade or drop and tune how picky Waivers and Trades are${ctx.entry.sport === "nfl" ? ", or switch between KeepTradeCut and Dynasty Daddy values" : ""}. New here? <a href="#/how">How it works</a>.</span><button type="button" class="more" data-tip-dismiss>Got it</button></div>` : ""}
    ${ctx.teamGuessed ? `<div class="banner"><span><strong>Pick your team.</strong> Suggestions are showing for ${esc(team)}. Choose yours in <a href="#/${esc(ctx.id)}/settings">Settings</a>, or add your Sleeper username on the <a href="#/leagues">Leagues</a> page so every league opens on your team.</span></div>` : ""}`;
  };

  // ---------- Settings tab pieces ----------

  /** Sliders. defs: { key: { label, min, max, step, fmt(v), help } }; values: { key: number }. */
  DH.knobsHtml = (ctx, defs, values) => `<div class="knobs">${Object.entries(defs).map(([k, d]) => `<div class="knob">
      <div class="lab"><label for="k-${k}-${esc(ctx.id)}">${esc(d.label)}</label><output data-out="${k}">${esc(d.fmt(Number(values[k])))}</output></div>
      <input type="range" id="k-${k}-${esc(ctx.id)}" data-knob="${k}" min="${d.min}" max="${d.max}" step="${d.step}" value="${values[k]}">
      <p>${d.help}</p></div>`).join("")}</div>`;

  // Both sports use the same list and existing league-scoped, synced preference.
  const protectedQuery = new Map();
  const protectKey = ctx => `${ctx.id}:${ctx.rosterId}`;
  DH.protectedLink = ctx => `<a class="more protected-link" href="#/${encodeURIComponent(ctx.id)}/settings/protected">Manage protected players</a>`;
  DH.protectedBadge = (locked, id) => locked.has(String(id)) ? '<span class="tag fit">Protected</span>' : "";
  const findText = (value) => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  DH.protectedPlayersHtml = (ctx, locked, players, chips) => {
    if (ctx.teamGuessed) return '<p>Choose your team above to manage player protection.</p>';
    const rows = [...new Map(players.filter(Boolean).map(p => [String(p.id), p])).values()].sort((a, b) =>
      Number(locked.has(String(b.id))) - Number(locked.has(String(a.id))) || a.name.localeCompare(b.name));
    if (!rows.length) return '<p>No rostered players to protect.</p>';
    const query = protectedQuery.get(protectKey(ctx)) || "";
    const matches = rows.filter(p => findText(p.name).includes(findText(query))).length;
    return `<div class="protected-panel">
      <p>Check any player you want Front Office to leave out of trade and drop suggestions. This doesn’t change anything in Sleeper.</p>
      <div class="protected-tools"><label for="protect-search-${esc(ctx.id)}">Find a rostered player</label>
        <input type="search" id="protect-search-${esc(ctx.id)}" data-protect-search value="${esc(query)}" placeholder="Player name">
        <span class="small muted" role="status" data-protect-count>${rows.filter(p => locked.has(String(p.id))).length} protected</span></div>
      <p data-protect-empty${matches ? " hidden" : ""}>No players match your search.</p>
      <ul class="protected-rows">${rows.map(p => `<li data-protect-name="${esc(findText(p.name))}"${findText(p.name).includes(findText(query)) ? "" : " hidden"}>
        <label><input type="checkbox" data-protect-player="${esc(p.id)}"${locked.has(String(p.id)) ? " checked" : ""}>
          <span><strong>${esc(p.name)}</strong> <span class="small muted">${chips(p.groups || [])} ${esc(p.team || "")}</span></span></label></li>`).join("")}</ul>
    </div>`;
  };
  DH.filterProtectedPlayers = (ctx, input) => {
    const panel = input.closest(".protected-panel");
    if (!panel) return;
    protectedQuery.set(protectKey(ctx), input.value);
    const q = findText(input.value);
    let matches = 0;
    for (const row of panel.querySelectorAll("[data-protect-name]")) {
      row.hidden = !row.dataset.protectName.includes(q);
      if (!row.hidden) matches++;
    }
    panel.querySelector("[data-protect-empty]").hidden = matches > 0;
  };
  DH.setPlayerProtection = (ctx, input) => {
    if (ctx.tab !== "settings" || ctx.teamGuessed) return;
    const id = input.dataset.protectPlayer;
    const locked = new Set((ctx.store.get("locked", []) || []).map(String));
    input.checked ? locked.add(id) : locked.delete(id);
    ctx.store.set("locked", [...locked]);
    ctx.rerender();
    DH.refocus(`input[data-protect-player="${CSS.escape(id)}"]`);
  };

  /** The Settings tab shell; sections: [{ title, note, body }]. */
  DH.settingsHtml = (sections) => sections.map((s) => `<section class="card section"${s.anchor ? ` id="${esc(s.anchor)}" tabindex="-1"` : ""}>
      <div class="section-head"><h2>${esc(s.title)}</h2>${s.note ? `<p>${s.note}</p>` : ""}</div>${s.body}</section>`).join("");

  // ---------- Rookie draft ----------

  // Same navigation and route names for football and basketball.
  DH.leagueTabs = [
    { id: "today", label: "Today" }, { id: "matchup", label: "Lineup" }, { id: "draft", label: "Draft" },
    { id: "moves", label: "Waivers" }, { id: "trades", label: "Trades" }, { id: "team", label: "Roster" },
    { id: "league", label: "League" }, { id: "settings", label: "Settings", icon: "gear" },
  ];
  DH.leagueSummaryHtml = (ctx, render) => ["team", "league", "settings"].includes(ctx.tab)
    ? `<div data-r="summary">${render()}</div>` : "";

  /**
   * Tabs to show. Draft and Matchup take turns: Draft while a rookies-only draft is pending,
   * Matchup during the season otherwise.
   */
  DH.visibleTabs = (tabs, rookieDraft, league) => tabs.filter((t) =>
    t.id === "draft" ? !!rookieDraft : t.id === "matchup" ? !rookieDraft && ["in_season", "post_season"].includes(league.status) : true);

  /** If the page asks for a tab that isn't shown (e.g. Draft with no draft pending), go to the first one. */
  DH.settleTab = function (ctx, tabs) {
    if (tabs.some((t) => t.id === ctx.tab)) return;
    ctx.tab = tabs[0].id;
    ctx.store.set("tab", ctx.tab);
    history.replaceState(null, "", `#/${ctx.id}/${ctx.tab}`);
  };

  /** The draft board: a card per pick you own. fmt: { rank(p) text, sub(p) html, basis } */
  DH.draftHtml = function (ctx, rd, myRosterId, fmt) {
    if (!rd) return "";
    const date = rd.start ? new Date(rd.start).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "date not set";
    const note = `${rd.rounds}-round ${rd.type} rookie draft, ${date}. Rookies are kept off the waiver wire (Team tab) until it's done. Targets assume the room drafts close to ${fmt.basis}, with a one-pick cushion, and are sorted by fit for your roster.`;
    let body;
    if (!rd.picks.length) {
      body = `<div class="empty">You don't own a pick in this draft. The top rookies on the board: ${rd.board.slice(0, 6).map((p) => `${esc(p.name)} (${esc(fmt.rank(p))})`).join(", ")}.</div>`;
    } else {
      body = `<div class="picks">${rd.picks.map((pk) => {
        const from = String(pk.fromRoster) !== String(myRosterId) ? `<small>via ${esc(DH.teamName(ctx.data, pk.fromRoster))}</small>` : "";
        const items = pk.targets.map((p, i) => `<li><span class="nm">${esc(p.name)}</span><span class="rank">${esc(fmt.rank(p))}</span>
            <span class="sub">${fmt.sub(p)}${i === 0 ? ' <span class="tag fit">Top fit</span>' : ""}</span></li>`).join("");
        return `<article class="pick">
          <div class="num">${pk.round}.${String(pk.pick).padStart(2, "0")}${from}</div>
          <div class="small muted">Pick ${pk.overall} overall · about ${pk.expected ? `the ${DH.fmt.ordinal(pk.overall)}-best rookie` : "end of the board"}</div>
          <ol>${items || '<li class="muted">No ranked rookies expected to be left.</li>'}</ol>
        </article>`;
      }).join("")}</div>`;
    }
    return `<section class="section"><div class="section-head"><h2>Rookie draft</h2><p>${esc(note)}</p></div>${body}</section>`;
  };

  // ---------- Matchup ----------

  // Optimal / current toggle on the matchup page: swap panes in place and remember the choice.
  if (typeof document !== "undefined") document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("button[data-mview]");
    if (!b) return;
    const v = b.dataset.mview, sec = b.closest(".scoreboard");
    for (const x of sec.querySelectorAll("button[data-mview]")) x.setAttribute("aria-pressed", String(x === b));
    for (const x of sec.querySelectorAll(".mv")) x.hidden = !x.classList.contains(`mv-${v}`);
    if (matchupStore) matchupStore.set("matchupView", v);
  });
  let matchupStore = null;
  const matchupCache = new Map(); // "<league>:<week>" -> Sleeper matchups (or a pending promise)

  const nflScheduleCache = new Map();
  const MATCHUP_FRESH = 60_000;
  const kickoffTimers = new WeakMap();
  function refreshAtKickoff(ctx, schedule) {
    if (!ctx.el) return; // headless renders do not keep timers alive
    const next = Math.min(...[...schedule.values()].filter(g => !g.started && g.start > Date.now() + 60_000).map(g => g.start));
    const current = kickoffTimers.get(ctx);
    if (current?.next === next) return;
    if (current) clearTimeout(current.timer);
    if (!Number.isFinite(next)) { kickoffTimers.delete(ctx); return; }
    // Redraw shortly before an on-screen recommendation could become illegal.
    const timer = setTimeout(() => {
      kickoffTimers.delete(ctx);
      ctx.rerender();
    }, Math.max(100, next - Date.now() - 60_000));
    kickoffTimers.set(ctx, { next, timer });
  }
  function scheduleFor(season, week, type, rerender) {
    const key = `${season}:${type}:${week}`;
    let r = nflScheduleCache.get(key);
    if (!r || Date.now() - r.at >= MATCHUP_FRESH) {
      r = { at: Date.now(), schedule: null, pending: true };
      nflScheduleCache.set(key, r);
      const query = new URLSearchParams({ dates: String(season), seasontype: String(type), week: String(week) });
      Promise.resolve().then(() => fetch(`https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?${query}`,
        { signal: AbortSignal.timeout(8000) }))
        .then(resp => resp.ok ? resp.json() : null)
        .then(data => { r.schedule = root.LineupEngine.nflSchedule(data, season, week, type); })
        .catch(() => {}).finally(() => { r.at = Date.now(); r.pending = false; rerender(); });
    }
    return r;
  }

  /**
   * The Matchup tab. sp: { sport, fits(id, slot), spread(points), chips(groups) html, groupsOf(id),
   * note } — the sport's slot rules. Loads this week's projections and matchups on first view.
   */
  DH.matchupHtml = function (ctx, sp) {
    const Lineup = root.LineupEngine;
    matchupStore = ctx.store;
    const proj = root[`PROJ_${sp.sport.toUpperCase()}`];
    if (!proj) {
      DH.loadScript(`data/${sp.sport}/proj.js`).then(ctx.rerender, () => {});
      return '<div class="loading" role="status">Loading this week\'s projections…</div>';
    }
    const data = ctx.data, league = data.league, week = proj.week;
    const nfl = sp.sport === "nfl";
    if ((sp.compact || nfl) && (!data.state || !["regular", "post"].includes(data.state.season_type) ||
      Number(data.state.season) !== Number(proj.season) || Number(data.state.week) !== week ||
      Number(league.season) !== Number(proj.season))) {
      return '<p class="muted">Projections aren’t verified for the current week. No lineup change suggested.</p>';
    }
    const type = data.state?.season_type === "post" ? 3 : 2;
    // Sleeper numbers playoff weeks globally; ESPN uses weeks within the postseason.
    const scheduleWeek = type === 3 ? week - 18 : week;
    const feed = nfl ? scheduleFor(proj.season, scheduleWeek, type, ctx.rerender) : null;
    const key = `${ctx.id}:${proj.season}:${week}`;
    let entry = matchupCache.get(key);
    if (!entry || Date.now() - entry.at >= MATCHUP_FRESH) {
      entry = { at: Date.now(), pending: true, fresh: false, list: nfl ? [] :
        (data.matchups?.week === week ? data.matchups.teams : []) };
      matchupCache.set(key, entry);
      const load = entry;
      DH.sleeper.get(`/league/${ctx.id}/matchups/${week}`)
        .then(m => { if (Array.isArray(m) && m.length) { load.list = m; load.fresh = true; } })
        .catch(() => {}).finally(() => { load.at = Date.now(); load.pending = false; ctx.rerender(); });
    }
    if (nfl && (!feed?.schedule || !entry.fresh)) return '<p class="muted">' +
      (feed?.pending || entry.pending ? "Checking kickoff times and current Sleeper starters…" :
        "Couldn’t verify kickoff times or current Sleeper starters. No lineup changes suggested.") + '</p>';
    if (nfl) refreshAtKickoff(ctx, feed.schedule);
    const matchups = entry.list || [];
    if (sp.compact && !matchups.length) return '<p class="muted">A current Sleeper matchup isn’t available yet.</p>';
    const rp = league.roster_positions || [];
    const slots = rp.filter((s) => !["BN", "IR", "TAXI"].includes(s));
    const scoring = league.scoring_settings || {};
    const players = data.players || {};
    const pname = (id) => (players[id] && players[id].full_name) || (/^[A-Z]{2,3}$/.test(id) ? `${id} defense` : `Player ${id}`);
    const injury = (id) => (players[id] && players[id].injury_status) || null;
    const raw = (id) => { const p = proj.players[id]; return p ? Lineup.score(p.s, scoring) : 0; };
    const factor = (id) => Lineup.AVAILABLE[injury(id)] ?? 1;
    const active = (r) => { const out = new Set([...(r.reserve || []), ...(r.taxi || [])].map(String)); return (r.players || []).map(String).filter((id) => !out.has(id)); };
    const mineRoster = data.rosters.find((r) => String(r.roster_id) === String(ctx.rosterId));
    const myM = matchups.find((m) => String(m.roster_id) === String(ctx.rosterId));
    const oppM = myM && myM.matchup_id != null ? matchups.find((m) => m.matchup_id === myM.matchup_id && String(m.roster_id) !== String(ctx.rosterId)) : null;
    let oppRoster = oppM ? data.rosters.find((r) => String(r.roster_id) === String(oppM.roster_id)) : null;
    const game = (id) => feed?.schedule?.get(Lineup.teamCode(players[id]?.team || (/^[A-Z]{2,3}$/.test(id) ? id : "")));
    const started = (id) => { const g = game(id); return g && (g.started || g.start <= Date.now() + 60_000); };
    // Unknown or unprojected players are not legal improvement candidates. Keep unknown
    // incumbents fixed until the feed can prove they can be moved, rather than guessing.
    const canMove = nfl ? (id) => game(id) ? !started(id) : !proj.players[id] &&
      (feed.schedule.size === 32 || (type === 2 && feed.schedule.size >= 24 && Boolean(players[id]?.team))) : () => true;
    const finalPoints = new Map();
    const usable = (m) => Array.isArray(m?.starters) && m.starters.length === slots.length;
    function recordFinal(m) {
      if (!nfl || !usable(m)) return true;
      return m.starters.every((p, i) => {
        const id = String(p || "0"), g = game(id);
        if (!g?.final) return true;
        const points = m.starters_points?.[i];
        if (!Number.isFinite(points)) return false;
        finalPoints.set(id, points);
        return true;
      });
    }
    if (!mineRoster) return '<p class="muted">Choose your team to see lineup advice.</p>';
    if ((nfl || sp.compact) && (!usable(myM) || !active(mineRoster).some((id) => proj.players[id]) || !recordFinal(myM))) {
      return '<p class="muted">Current starters, final scores, or projections are missing. No lineup change suggested.</p>';
    }
    if (nfl && (!usable(oppM) || !recordFinal(oppM))) oppRoster = null;
    const pts = (id) => finalPoints.get(id) ?? raw(id) * factor(id);
    const candidates = (r, m) => nfl ? active(r).filter(id => proj.players[id] || m?.starters?.some(p => String(p) === id)) : active(r);
    const res = Lineup.matchup({
      slots, fits: sp.fits, pts, spread: sp.spread, canMove, final: id => finalPoints.has(id),
      mine: { active: candidates(mineRoster, myM), starters: (myM && myM.starters) || mineRoster.starters },
      theirs: oppRoster ? { active: candidates(oppRoster, oppM), starters: (oppM && oppM.starters) || oppRoster.starters } : null,
    });
    const log = () => {
      if (!nfl || !DH.privateDecisionPanel || ctx.teamGuessed) return "";
      const baseline = Lineup.matchup({ slots, fits: sp.fits, spread: sp.spread, canMove,
        pts: id => finalPoints.get(id) ?? raw(id), mine: { active: candidates(mineRoster, myM), starters: myM.starters } });
      const expiresAt = Math.min(...[...feed.schedule.values()].filter(g => !g.started && g.start > Date.now() + 60_000).map(g => g.start - 60_000));
      return DH.privateDecisionPanel(ctx, { sport: "nfl", season: Number(proj.season), week, slots,
        checkedAt: Math.min(feed.at, entry.at), expiresAt, set: res.me.current, app: res.me.best, baseline: baseline.me.best,
        projectionAt: proj.updated, fixed: res.me.current.flatMap((id, i) => id && !canMove(id) ? [i] : []),
        candidates: candidates(mineRoster, myM).filter(canMove).map(id => ({ id, raw: raw(id), adjusted: pts(id),
          injury: injury(id), fits: slots.flatMap((slot, i) => sp.fits(id, slot) ? [i] : []) })),
        projectedGain: res.me.bestTotal - res.me.currentTotal });
    };
    const changed = res.changes;
    const gain = res.me.bestTotal - res.me.currentTotal;
    const planNames = changed.map(({ start, sit }) => [start, sit]).flat().filter(Boolean);
    // A linked swap becomes unavailable when either an incoming or outgoing player's game begins.
    const kickoff = nfl ? Math.min(...planNames.map(id => game(id)?.start).filter(Number.isFinite)) : Infinity;
    const when = !Number.isFinite(kickoff) ? "" : `<time datetime="${new Date(kickoff).toISOString()}">${esc(new Date(kickoff).toLocaleString([], {
      weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
    }))}</time>`;
    const deadline = nfl ? (when ? `Before ${when} (first verified kickoff in this plan).` : "Check kickoff locks in Sleeper; exact cutoff not verified.")
      : "Make the changes before affected games lock in Sleeper.";
    const watch = [...new Set(changed.map(d => d.start).filter(id => id && ["Questionable", "Doubtful"].includes(injury(id))))];
    const timingAndGain = () => DH.actionFacts([
      ["By", deadline], ["Projected gain", `+${gain.toFixed(1)} fantasy points for the full plan`],
      ...(watch.length ? [["Recheck", `${watch.map(id => `${esc(pname(id))} (${esc(injury(id))})`).join(", ")} before lock.`]] : []),
    ]);
    if (sp.compact) {
      if (!changed.length || gain <= 0.05) return '<p>No projected scoring upgrade among the slots you can still change.</p>' + log();
      if (changed.length > 3) return `<p><strong>${changed.length} linked slot changes.</strong> Open the full lineup before making any swap.</p>${timingAndGain()}` + log();
      const show = changed.map((d) => `<li><strong>${esc(d.start ? pname(d.start) : "Leave open")}</strong> at ${esc(slotLabel(d.slot))}${d.sit ? ` (currently ${esc(pname(d.sit))})` : ""}</li>`).join("");
      return `<ol class="action-list">${show}</ol>${timingAndGain()}${changed.length > 1 ? '<p class="small muted">Apply these slot changes together.</p>' : ""}` + log();
    }
    const f1 = (v) => v.toFixed(1);
    const oppName = oppRoster ? DH.teamName(data, oppRoster.roster_id) : null;
    const tag = (id) => {
      const inj = injury(id), p = proj.players[id];
      const bits = [];
      if (nfl && started(id)) bits.push('<span class="tag">Kickoff locked</span>');
      if (inj) bits.push(`<span class="tag inj">${esc(inj)}</span>`);
      if (!p) bits.push(`<span class="tag warn">${sp.sport === "nfl" ? "No game" : "No games"}</span>`);
      else if (sp.sport === "nba") bits.push(`<span class="tag">${p.g} game${p.g === 1 ? "" : "s"}</span>`);
      else if (p.opp && p.opp.length) bits.push(`<span class="muted small">vs ${esc(p.opp.join(", "))}</span>`);
      return bits.join(" ");
    };
    const who = (id) => id ? `<span class="pname"><strong>${esc(pname(id))}</strong> ${sp.chips(sp.groupsOf(id))} ${tag(id)}</span>` : '<span class="muted">Empty</span>';

    const view = ctx.store.get("matchupView", "best") === "current" ? "current" : "best";
    const bestIds = new Set(res.me.best.filter(Boolean)), curIds = new Set(res.me.current.filter(Boolean));
    // What to do with one of your players: start him (in your best lineup, not set) or sit him (set, not best).
    const action = (id) => !id ? "" : bestIds.has(id) && !curIds.has(id) ? ' <span class="tag fit">Start</span>'
      : curIds.has(id) && !bestIds.has(id) ? ' <span class="tag warn">Sit</span>' : "";
    const benchOf = (roster, lineup) => {
      const on = new Set(lineup.filter(Boolean));
      return active(roster).filter((id) => !on.has(id)).sort((x, y) => pts(y) - pts(x));
    };

    // Scoreboard and lineups, for one view: each team's best lineup, or the lineups set in Sleeper now.
    const pane = (mode) => {
      const cur = mode === "current";
      const mine = cur ? res.me.current : res.me.best;
      const myTotal = cur ? res.me.currentTotal : res.me.bestTotal, theirTotal = res.them ? (cur ? res.them.currentTotal : res.them.bestTotal) : 0;
      const wp = cur ? res.winProbCurrent : res.winProb;
      const gap = res.me.bestTotal - res.me.currentTotal;
      const mySub = cur ? (gap > 0.05 ? `${f1(gap)} below your best` : "Already your best")
        : (gap > 0.05 ? `+${f1(gap)} over your Sleeper lineup` : "Same as your Sleeper lineup");
      const theirGap = res.them ? res.them.bestTotal - res.them.currentTotal : 0;
      const theirSub = cur ? (theirGap > 0.05 ? `${f1(theirGap)} below their best` : "Already their best") : "If they start their best";
      const board = `<div class="sb-row">
        <div class="sb-side"><span class="eyebrow">You</span><span class="big">${f1(myTotal)}</span><span class="small muted">${mySub}</span></div>
        ${res.them ? `<div class="sb-mid"><span class="eyebrow">Win chance</span><span class="big">${Math.round(wp * 100)}%</span>
          <div class="wp" role="img" aria-label="Win chance ${Math.round(wp * 100)} percent"><i style="width:${(wp * 100).toFixed(0)}%"></i></div></div>
        <div class="sb-side right"><span class="eyebrow">${esc(oppName)}</span><span class="big">${f1(theirTotal)}</span><span class="small muted">${theirSub}</span></div>`
        : `<div class="sb-side"><span class="muted">${matchups.length ? "No opponent this week." : "Matchups for this week aren't set in Sleeper yet."}</span></div>`}
      </div>`;
      // Your lineup only: starters slot by slot, then your bench as BN rows.
      const row = (slot, id, extra = "") => `<tr class="${extra}"><td class="slot">${esc(slotLabel(slot))}</td><td>${who(id)}${action(id)}</td><td class="num">${id ? f1(pts(id)) : "–"}</td></tr>`;
      const starters = slots.map((slot, i) => row(slot, mine[i])).join("");
      const bench = benchOf(mineRoster, mine).map((id, k) => row("BN", id, `bench-row${k ? "" : " first"}`)).join("");
      const table = `<div class="table-wrap"><table class="lineups"><thead><tr><th>Slot</th><th>Player</th><th class="num">Pts / proj.</th></tr></thead><tbody>${starters}${bench}</tbody></table></div>`;
      return `<div class="mv mv-${mode}"${mode === view ? "" : " hidden"}>${board}${table}</div>`;
    };
    const toggle = `<div class="seg" role="group" aria-label="Which lineups">${[["best", "Optimal"], ["current", "Current"]]
      .map(([v, l]) => `<button type="button" data-mview="${v}" aria-pressed="${view === v}">${l}</button>`).join("")}</div>`;
    const lineups = `<section class="card section scoreboard">
      <div class="section-head mv-head"><h2>Week ${week}${oppName ? ` · vs ${esc(oppName)}` : ""}</h2>${toggle}
        <p><span class="mv mv-best"${view === "best" ? "" : " hidden"}>Optimal: each team's best lineup by projected points, keeping locked starters.</span><span class="mv mv-current"${view === "current" ? "" : " hidden"}>Current: the lineups set in Sleeper right now.</span>
          Scored with this league's settings${sp.note ? `. ${sp.note}` : ""}. Out, IR and suspended players${sp.sport === "nfl" ? " and byes" : " and players without games"} count 0.</p></div>
      ${pane("best")}${pane("current")}</section>`;

    // Changes
    let changes;
    if (!res.changes.length || res.me.bestTotal - res.me.currentTotal <= 0.05) changes = '<div class="empty">No projected scoring upgrade among the slots you can still change.</div>';
    else changes = `<ol class="changes">${res.changes.map((c) => `<li><span class="muted">${esc(slotLabel(c.slot))}:</span> ${c.start ? who(c.start) : "Leave open"}${c.sit ? ` (currently ${esc(pname(c.sit))})` : ""}</li>`).join("")}</ol><p class="small muted">Apply the full set of slot changes together. Already-started players stay fixed.</p>`;

    // Before lineups lock: questionable starters and close calls.
    const notes = [];
    const risky = res.me.best.filter((id) => id && canMove(id) && ["Questionable", "Doubtful"].includes(injury(id)));
    if (risky.length) notes.push(`Check before ${sp.sport === "nfl" ? "kickoff" : "games lock"}: ${risky.map((id) => `${esc(pname(id))} (${esc(injury(id))})`).join(", ")}. Projections count Questionable at 85% and Doubtful at 25%.`);
    const benchIds = benchOf(mineRoster, res.me.best);
    const tossups = res.me.best.map((id, i) => {
      if (!id) return null;
      const alt = canMove(id) && benchIds.filter((b) => canMove(b) && sp.fits(b, slots[i]))[0];
      return alt && pts(id) - pts(alt) < 1 ? `${esc(pname(id))} over ${esc(pname(alt))} at ${esc(slotLabel(slots[i]))} is a toss-up (${f1(pts(id))} vs ${f1(pts(alt))})` : null;
    }).filter(Boolean);
    if (tossups.length) notes.push(`${tossups.slice(0, 3).join("; ")}.`);

    return `${lineups}${log()}
      <section class="section"><div class="section-head"><h2>Lineup changes</h2><p>Compared with the lineup you have set in Sleeper for week ${week}.</p></div>${changes}${changed.length && gain > 0.05 ? timingAndGain() : ""}</section>
      ${notes.length ? `<section class="section"><div class="section-head"><h2>Before ${sp.sport === "nfl" ? "kickoff" : "games lock"}</h2></div><ul class="notes">${notes.map((n) => `<li>${n}</li>`).join("")}</ul></section>` : ""}
      <p class="small muted">Projections: Sleeper, week ${week}, refreshed ${esc(new Date(proj.updated).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }))} (twice a day). Win chance compares the two lineups shown.</p>`;
  };

  // Values may include escaped HTML (e.g. a verified deadline's <time> element).
  DH.actionFacts = (rows) => `<dl class="action-facts">${rows.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${value}</dd></div>`).join("")}</dl>`;

  /** A short action view for the team already selected in this league. Advice only. */
  DH.actionsHtml = function (ctx, { lineup, lineupTitle = "Start / sit", lineupLink = "Open full matchup", moves, trades, info, draft, inSeason }) {
    if (ctx.teamGuessed) return `<section class="section next-actions"><h2>What to do next</h2>
      <p><a href="#/${encodeURIComponent(ctx.id)}/settings">Choose your team</a> to see moves for your roster.</p></section>`;
    const href = (tab) => `#/${encodeURIComponent(ctx.id)}/${tab}`;
    const card = (title, body, link, label) => `<article class="card action-card"><h3>${esc(title)}</h3>${body}
      ${link ? `<a href="${href(link)}">${esc(label)}</a>` : ""}</article>`;
    const names = ids => (ids || []).map(id => esc(info[id]?.name || `Player ${id}`)).join(", ");
    const move = moves?.[0], trade = trades?.[0];
    const moveBody = move ? `<p><strong>Add ${esc(move.add.name)}</strong>${move.drop ? ` · Drop ${esc(move.drop.name)}` : " · Open roster spot"}</p>
      ${DH.waiverBrief(move)}` : "<p>No waiver move recommended.</p>";
    const tradeBody = trade ? `<p>Offer <strong>${names(trade.give)}</strong> for <strong>${names(trade.get)}</strong> to ${esc(DH.teamName(ctx.data, trade.partner))}.</p>
      ${DH.tradeBrief(trade, info, { compact: true })}` : "<p>No trade recommended.</p>";
    const first = draft
      ? card("Rookie draft", "<p>Your rookie draft is active or pending. Use the draft board to compare available picks.</p>", "draft", "Open draft board")
      : inSeason ? card(lineupTitle, lineup, "matchup", lineupLink)
      : card(lineupTitle, "<p>No active weekly matchup. Focus on roster moves and trades.</p>");
    return `<section class="section next-actions" aria-labelledby="next-actions-title">
      <div class="section-head"><h2 id="next-actions-title">What to do next</h2></div>
      <p class="small muted action-status">${ctx.source === "live" ? "Advice only. Make your moves in Sleeper." :
        "Saved roster snapshot. Verify availability and any moves in Sleeper."}</p>
      <div class="action-grid">${first}${card("Add / drop", moveBody, "moves", "See waiver moves")}${card("Trades", tradeBody, "trades", "See trade ideas")}</div></section>`;
  };

  // ---------- Shared move cards ----------
  const moveNumbers = (note, rows) => `<details class="fold trade-math"><summary>See the numbers</summary>
    <p class="small muted">${esc(note)}</p>${DH.actionFacts(rows)}</details>`;
  const movePackage = (a, b) => `<div class="trade-sides">${a}<div class="arrow" aria-hidden="true">⇄</div>${b}</div>`;
  const moveSide = (label, style, list) => `<div class="tside"><span class="verb ${style}">${label}</span><ul>${list}</ul></div>`;
  const playerSummary = (p, meta) => `<li><span class="nm">${esc(p.name)}</span><span class="meta">${meta(p)}</span></li>`;

  // Narrative first; keep the three different value measures distinct.
  const tradeGroup = g => ({ G: "guard", F: "forward", C: "center", UTIL: "utility", QB: "quarterback", RB: "running back",
    WR: "wide receiver", TE: "tight end", FLEX: "flex", SUPER_FLEX: "superflex", DL: "defensive line", LB: "linebacker",
    DB: "defensive back", IDP: "defense", off: "offense", idp: "defense" })[g] || "other";
  const joined = list => list.length > 2 ? `${list.slice(0, -1).join(", ")}, and ${list.at(-1)}` : list.join(" and ");
  DH.tradeBrief = (t, info, { compact = false, teams, marketSource = "", playerDetails } = {}) => {
    const signed = v => Number.isFinite(v) ? `${v >= 0 ? "+" : "−"}${Math.round(Math.abs(v)).toLocaleString()}` : "Not estimated";
    const names = ids => joined((ids || []).map(id => esc(info[id]?.name || `Player ${id}`)));
    const changes = t.myChanges || [];
    const gain = t.myStarterGain ?? t.myGain;
    const top = changes.filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])[0]?.[0];
    const marketLoss = Number.isFinite(t.myMarketDelta) && t.myMarketDelta < 0;
    const declining = (t.shape || []).filter(c => c.after < c.before);
    const starterLosses = changes.filter(([g, v]) => v < 0 && !declining.some(c => c.group === g)).map(([g]) => tradeGroup(g));
    const relief = (t.fills || []).map(tradeGroup);
    const benefit = gain > 0 ? `Improves your starting lineup${top ? `, with the biggest upgrade at ${tradeGroup(top)}` : ""}.`
      : gain < 0 ? (t.myGain > 0 ? "Helps your bench, but weakens your starting lineup." : "Adds roster value, but weakens your starting lineup.")
      : t.myGain > 0 ? "Improves your first backups. Your starting lineup is unchanged."
      : "A dynasty value play, not a starting lineup upgrade.";
    const watch = [
      ...(declining.length ? [`Less depth at ${joined(declining.map(c => tradeGroup(c.group)))} (${joined(declining.map(c => `${c.after} ${tradeGroup(c.group)}${c.after === 1 ? "" : "s"} left`))})`] : []),
      ...(starterLosses.length && (gain ?? 0) >= 0 ? [`less starting-lineup value at ${joined(starterLosses)}`] : []),
      ...(marketLoss ? ["you give up some dynasty market value"] : []),
    ];
    const upper = v => v.charAt(0).toUpperCase() + v.slice(1);
    const before = t.myDrop?.length ? `<p class="trade-release"><strong>Also release:</strong> ${names(t.myDrop)} to make room.</p>` : "";
    const appeal = relief.length ? `They get help at ${joined(relief)}${t.theirGain > 0 ? " and improve their starting lineup" : ""}.` : "The model doesn’t identify a specific need this fills.";
    const balance = t.balance;
    const nowText = balance?.nowShare == null ? "" : balance.nowShare > 0.00001 ? "Current-season lineup estimate improves." :
      balance.nowShare < -0.00001 ? "Current-season lineup estimate declines." : "Current-season lineup estimate is unchanged.";
    const benefitText = balance && gain > 0 ? benefit.replace("starting lineup","dynasty starting lineup") : benefit;
    const headline = `<div class="trade-readout">${before}<p><strong>Why it helps you:</strong> ${benefitText}${nowText?" "+nowText:""}</p>
      ${balance && marketLoss ? '<p><strong>Why pay more:</strong> The estimated current lineup and dynasty starters both improve, at a limited market cost.</p>' : ""}
      ${watch.length ? `<p><strong>Trade-off:</strong> ${upper(watch.join("; "))}.</p>` : ""}
      ${compact ? "" : `<p><strong>Why they might say yes:</strong> ${appeal}</p>`}</div>`;
    if (compact) return headline;
    const gap = Number.isFinite(t.fairness) ? Math.round(Math.abs(1 - t.fairness) * 100) : null;
    const uneven = t.give.length !== t.get.length;
    const checked = changes.map(([g, v]) => `${tradeGroup(g)} ${signed(v)}`).join(", ");
    const ranks = (t.fills || []).filter(g => t.theirRanks?.[g] && teams).map(g =>
      `${tradeGroup(g)}: ${DH.fmt.ordinal(t.theirRanks[g])} of ${teams}`).join(", ");
    return headline + moveNumbers("Dynasty model values, not fantasy points. " + marketSource, [
        ["Your "+(balance?"dynasty ":"")+"starting lineup", `${signed(gain)}${checked ? ` (${checked})` : ""}`],
        ["Your lineup + first backups", signed(t.myGain)],
        ["Dynasty market value", signed(t.myMarketDelta)],
        ...(balance ? [[balance.nowLabel+" lineup change",balance.nowShare==null?"Insufficient current data":`${balance.nowShare>=0?"+":"−"}${(Math.abs(balance.nowShare)*100).toFixed(1)}% (estimate, not win probability)`]] : []),
        ["Value to your roster", `${signed(t.myValue)} (surplus bench players count less)`],
        ["Their starting lineup", `${signed(t.theirGain)}${ranks ? ` · Before the trade: ${ranks}` : ""}`],
        ["Package gap", `${gap == null ? "Not estimated" : `About ${gap}% after adjustments`}${uneven && gap != null ? " (the best player gets extra weight in a 2-for-1)" : ""}`],
        ...((t.shape || []).length ? [["Your depth", t.shape.map(c => `${tradeGroup(c.group)} ${c.before} → ${c.after} (target ${c.target})`).join("; ") + ". Multi-position players can count in more than one group."]] : []),
        ...(t.theirDrop?.length ? [["They’d also release", names(t.theirDrop)]] : []),
        ...(playerDetails ? [...new Set([...t.give, ...t.get])].map(id => [info[id]?.name || `Player ${id}`, playerDetails(info[id])]) : []),
      ]);
  };

  DH.tradeCards = (trades, info, fmt, teams) => trades.map((t, i) => {
    const side = ids => ids.map(id => playerSummary(info[id], fmt.meta)).join("");
    return `<article class="trade trade-plain"><header><span class="step">${i + 1}</span>
      <span>Trade with <strong>${esc(fmt.partner(t.partner))}</strong></span></header>
      ${movePackage(moveSide("You give", "drop", side(t.give)), moveSide("You get", "add", side(t.get)))}
      ${DH.tradeBrief(t, info, { teams, marketSource: fmt.marketSource, playerDetails: fmt.playerDetails })}
      <button type="button" class="more" data-analyze-trade="${i}">Analyze this trade</button>
    </article>`;
  }).join("");

  // Shared hypothetical trade builder. No transaction API, no writes or saved offers.
  const tradeDrafts = new Map();
  DH.tradeAnalyzerHtml = () => '<section class="section trade-analyzer" data-trade-analyzer aria-label="Trade analyzer"></section>';

  DH.bindTradeAnalyzer = (el, ctx, result, source) => {
    if (ctx.tab !== "trades") return;
    const panel = el.querySelector("[data-trade-analyzer]");
    const model = result.tradeAnalyzer;
    if (!panel || !model) return;
    const info = result.info, key = ctx.id + ":" + model.me.id;
    const saved = tradeDrafts.get(key) || {partner:"",give:[],get:[]};
    const state = {partner:String(saved.partner),give:saved.give.slice(),get:saved.get.slice(),otherGive:saved.otherGive || "",otherGet:saved.otherGet || ""};
    const partner = () => model.partners.find(p => String(p.id) === state.partner);
    if (!partner()) { state.partner = ""; state.get = []; state.otherGet = ""; }
    const candidates = side => side === "give" ? model.me : partner();
    const sync = () => {
      for (const side of ["give","get"]) state[side] = state[side].filter(id => candidates(side)?.all.includes(id));
      tradeDrafts.set(key,state);
    };
    sync();
    const money = (v,unit) => unit === "FP/G" ? v.toFixed(1) + " FP/G" : DH.fmt.int(v);
    const signed = (v,unit) => (v >= 0 ? "+" : "−") + money(Math.abs(v),unit);
    const status = (id,team) => [info[id]?.groups?.join("/") || "Other",info[id]?.injury,
      !team.active.includes(id) ? "IR/taxi" : "",team === model.me && model.protected(id) ? "Protected" : ""].filter(Boolean).join(" · ");
    panel.innerHTML = `<div class="section-head"><h2>Trade analyzer</h2><p>Build your own offer. See how each team changes without sending anything to Sleeper.</p></div>
      <article class="trade trade-builder">
        <label class="analyzer-team">Trade with
          <select data-analyzer-team><option value="">Choose a team</option>${model.partners.slice().sort((a,b)=>DH.teamName(ctx.data,a.id).localeCompare(DH.teamName(ctx.data,b.id))).map(p =>
            `<option value="${esc(p.id)}"${String(p.id) === state.partner ? " selected" : ""}>${esc(DH.teamName(ctx.data,p.id))}</option>`).join("")}</select></label>
        <div class="analyzer-sides"><div data-analyzer-side="give"></div><div data-analyzer-side="get"></div></div>
        <button class="more" type="button" data-analyzer-clear>Clear trade</button>
        <div data-analyzer-result aria-live="polite"></div>
        <p class="muted small analyzer-note">Draft picks and FAAB can be noted manually, but aren’t valued or ownership-checked. Trade deadlines aren’t verified here.</p>
      </article>`;
    const sideNode = side => panel.querySelector(`[data-analyzer-side="${side}"]`);
    function selected(side) {
      const node = sideNode(side).querySelector("[data-analyzer-selected]");
      if (!node) return;
      const ids = state[side];
      node.innerHTML = ids.length ? ids.map(id => `<button type="button" class="analyzer-chip" data-analyzer-remove="${esc(id)}" data-side="${side}" aria-label="Remove ${esc(info[id].name)}">${esc(info[id].name)} <span aria-hidden="true">×</span></button>`).join("") : '<span class="muted small">None selected</span>';
      sideNode(side).querySelector("[data-analyzer-count]").textContent = ids.length;
    }
    function drawSide(side) {
      const team = candidates(side), label = side === "give" ? "You give" : "You get", node = sideNode(side);
      if (!team) { node.innerHTML = `<h3>${label}</h3><p class="muted small">Choose the other team first.</p>`; return; }
      const players = team.all.filter(id => info[id]).sort((a,b)=>info[a].name.localeCompare(info[b].name));
      node.innerHTML = `<h3 class="${side === "give" ? "loss" : "gain"}">${label} <span data-analyzer-count></span></h3>
        <div class="analyzer-selected" data-analyzer-selected></div>
        <input type="search" data-analyzer-search="${side}" aria-label="Find a player to ${side}" placeholder="Search players">
        <div class="analyzer-players" role="group" aria-label="${label} players">${players.map(id => `<label class="analyzer-player" data-analyzer-row data-search-text="${esc((info[id].name+" "+status(id,team)).toLowerCase())}">
          <input type="checkbox" data-analyzer-player="${esc(id)}" data-side="${side}" ${state[side].includes(id) ? "checked" : ""}>
          <span><strong>${esc(info[id].name)}</strong><small>${esc(status(id,team))}</small></span></label>`).join("")}</div>
        <p class="muted small" data-analyzer-no-results hidden>No matching players.</p>
        <details class="analyzer-other small"${(side==="give"?state.otherGive:state.otherGet) ? " open" : ""}><summary>Other assets (optional)</summary><input type="text" maxlength="180" aria-label="Other assets to ${side}" data-analyzer-other="${side}" value="${esc(side==="give"?state.otherGive:state.otherGet)}" placeholder="e.g. 2027 first-round pick"></details>`;
      selected(side);
    }
    const results = panel.querySelector("[data-analyzer-result]");
    const direction = d => d > 1e-8 ? "Stronger" : d < -1e-8 ? "Weaker" : "Unchanged";
    const trend = d => d > 1e-8 ? "gain" : d < -1e-8 ? "loss" : "";
    function drawResult() {
      const out = root.TradeEngine.evaluate(model,state.partner,state.give,state.get,{give:state.otherGive.trim(),get:state.otherGet.trim()});
      if (!out) { results.innerHTML = '<p class="muted analyzer-empty">Select players or enter other assets on each side to compare the deal.</p>'; return; }
      const team = DH.teamName(ctx.data,state.partner), both = out.give.concat(out.get);
      const market = out.rows.find(r => r.market);
      const missing = out.unpriced || market.give.unknown || market.get.unknown || both.some(id=>!model.metrics.find(m=>m.market).applies(id));
      const delta = market.get.total-market.give.total;
      const marketText = missing ? "Not fully valued" : Math.abs(delta) < 1e-8 ? "Even value" : delta > 0 ? "You gain dynasty value" : "You give up dynasty value";
      const fair = out.fairness ? (out.fairness.within ? "Within your fairness setting" : `Adjusted offer favors ${out.fairness.favors}`) : "Fairness not estimated for all assets";
      const warnings = [
        ...(out.mine.open ? [`You need ${out.mine.open} more active roster spot${out.mine.open === 1 ? "" : "s"}.`] : []),
        ...(out.theirs.open ? [`${team} needs ${out.theirs.open} more active roster spot${out.theirs.open === 1 ? "" : "s"}.`] : []),
        ...(out.mine.open || out.theirs.open ? ["No drops included; lineup estimates are before any cuts."] : []),
        ...(out.unpriced ? ["Other assets are not priced or ownership-verified; only the player portion is evaluated."] : []),
        ...(out.playerYouthRisk ? [out.unpriced
          ? "Player-only long-term risk: you give up valuable young players for older players. Unpriced assets could change the overall deal."
          : "Long-term risk: this package exchanges valuable young players for older players."] : []),
        ...(out.balance && !out.balance.allowed ? [(out.mine.open?"Before any cuts, this":"This")+" would not meet your dynasty recommendation rules: "+out.balance.reason+"."] : []),
        ...(out.reserve.length ? ["Incoming IR/taxi players count as active here; check reserve eligibility."] : []),
        ...(out.protected.length ? [`You selected protected player${out.protected.length === 1 ? "" : "s"}: ${out.protected.map(id=>info[id].name).join(", ")}.`] : []),
        ...(both.some(id=>!model.metrics.some(m=>m.applies(id))) ? ["At least one player has no supported valuation."] : []),
      ];
      const rows = out.rows.filter(r=>r.mine && (r.key !== "idp" || ctx.data.league.roster_positions.some(s=>["DL","LB","DB","IDP_FLEX"].includes(s))));
      const starterChanges = rows.filter(r=>r.key !== "market").flatMap(r=>["mine","theirs"].map(side=>{
        const v=r[side];
        const who=side==="mine" ? "You" : team;
        const names=ids=>ids.map(id=>esc(info[id]?.name || id)).join(", ");
        return v.enter.length || v.exit.length ? `<p><strong>${esc(who)} · ${r.key==="idp"?"IDP":"available lineup"}:</strong> ${v.enter.length?"In: "+names(v.enter):""}${v.enter.length&&v.exit.length?"; ":""}${v.exit.length?"out: "+names(v.exit):""}.</p>` : "";
      })).join("");
      const lineText = (r,which) => {
        const v=r[which], partial=which==="mine" ? r.coverage.mine || r.coverage.mineBefore : r.coverage.theirs || r.coverage.theirsBefore;
        return `<span class="${trend(v.delta)}">${direction(v.delta)}</span>${partial ? '<small class="muted">Partial estimate</small>' : ""}`;
      };
      results.innerHTML = `<div class="analyzer-readout"><h3>Trade impact</h3>
        <p><strong>${marketText}</strong> · ${esc(fair)}.</p>
        <div class="analyzer-impact"><div></div><strong>You</strong><strong>${esc(team)}</strong>
        ${rows.map(r=>`<span>${esc(r.label)} lineup</span><div>${lineText(r,"mine")}</div><div>${lineText(r,"theirs")}</div>`).join("")}</div>
        ${starterChanges}
        ${warnings.length ? '<div class="analyzer-warning">'+warnings.map(w=>`<p>${esc(w)}</p>`).join("")+'</div>' : ""}
        <p class="muted small">Best eligible lineups, counting players once. Current-production estimates aren't matchup projections or guaranteed wins.</p>
        ${moveNumbers(source + " · Dynasty and current values are different scales. Adjusted fairness uses the same player premium as trade ideas; it does not account for unselected cuts.",[
          ["Dynasty package (give → get)",money(market.give.total,market.unit)+" → "+money(market.get.total,market.unit)+(missing?" (valued assets only)":"")],
          ...(out.fairness ? [["Adjusted package gap",Math.round(out.fairness.gap*100)+"%"]] : []),
          ...rows.flatMap(r=> [["Your "+r.label.toLowerCase()+" lineup",money(r.mine.before,r.unit)+" → "+money(r.mine.after,r.unit)+" ("+signed(r.mine.delta,r.unit)+")"],
            [team+" · "+r.label.toLowerCase()+" lineup",money(r.theirs.before,r.unit)+" → "+money(r.theirs.after,r.unit)+" ("+signed(r.theirs.delta,r.unit)+")"]])
        ])}</div>`;
    }
    function refresh() { sync(); drawSide("give"); drawSide("get"); drawResult(); }
    panel.onchange = e => {
      const t = e.target;
      if (t.matches("[data-analyzer-team]")) { state.partner=t.value; state.get=[]; state.otherGet=""; sync(); drawSide("get"); drawResult(); }
      if (t.matches("[data-analyzer-player]")) {
        const side=t.dataset.side,id=t.dataset.analyzerPlayer;
        state[side]=t.checked ? [...new Set([...state[side],id])] : state[side].filter(x=>x!==id);
        sync(); selected(side); drawResult();
      }
    };
    panel.oninput = e => {
      const t = e.target;
      if(t.matches("[data-analyzer-other]")) { state[t.dataset.analyzerOther==="give"?"otherGive":"otherGet"]=t.value;sync();drawResult();return; }
      if (!t.matches("[data-analyzer-search]")) return;
      const node=sideNode(t.dataset.analyzerSearch), q=t.value.trim().toLowerCase();
      let n=0;
      for (const r of node.querySelectorAll("[data-analyzer-row]")) { r.hidden=!r.dataset.searchText.includes(q); if(!r.hidden)n++; }
      node.querySelector("[data-analyzer-no-results]").hidden=!!n;
    };
    panel.onclick = e => {
      const b=e.target.closest("button");
      if (!b) return;
      if (b.matches("[data-analyzer-clear]")) {state.give=[];state.get=[];state.otherGive="";state.otherGet="";refresh();}
      if (b.matches("[data-analyzer-remove]")) {
        const side=b.dataset.side,id=b.dataset.analyzerRemove;
        state[side]=state[side].filter(x=>x!==id);sync();selected(side);
        const box=Array.from(sideNode(side).querySelectorAll("[data-analyzer-player]")).find(x=>x.dataset.analyzerPlayer===id);
        if(box) { box.checked=false; box.focus(); } drawResult();
      }
    };
    for (const button of el.querySelectorAll("[data-analyze-trade]")) button.onclick=()=> {
      const t=result.trades[Number(button.dataset.analyzeTrade)];
      if(!t)return;
      state.partner=String(t.partner);state.give=t.give.map(String);state.get=t.get.map(String);state.otherGive="";state.otherGet="";
      panel.querySelector("[data-analyzer-team]").value=state.partner;refresh();
      panel.scrollIntoView({block:"start"});panel.querySelector("[data-analyzer-team]").focus({preventScroll:true});
    };
    refresh();
  };

  DH.waiverBrief = m => {
    const need = [...new Set((m.fixes?.length ? m.fixes : m.fills || []).map(tradeGroup))];
    const benefit = m.kind === "balance" && need.length ? `Fills a gap at ${joined(need)}.`
      : m.kind === "balance" ? `Rebalances your roster toward ${m.side === "idp" ? "defense" : "offense"}.`
      : m.starts ? "Fits into your modeled starting lineup."
      : need.length ? `Adds depth at ${joined(need)}.` : "Adds bench depth.";
    const p = m.add;
    const risk = ["Questionable", "Doubtful", "GTD", "DTD"].includes(p.injury)
      ? `<p><strong>Check before claiming:</strong> ${esc(p.name)} is listed ${esc(p.injury)}.</p>` : "";
    return `<div class="trade-readout"><p><strong>Why it helps:</strong> ${benefit}</p>${risk}</div>`;
  };

  DH.waiverCards = (moves, fmt) => moves.map((m, i) => {
    const rows = [["Add", fmt.playerDetails(m.add)],
      ...(m.drop ? [["Drop", fmt.playerDetails(m.drop)]] : []),
      ...fmt.change(m)];
    return `<article class="trade trade-plain waiver-plain"><header><span class="step">${i + 1}</span><span>Claim idea</span></header>
      ${movePackage(moveSide("Add", "add", playerSummary(m.add, fmt.meta)),
        moveSide(m.drop ? "Drop" : "Roster spot", "drop", m.drop ? playerSummary(m.drop, fmt.meta) : "<li>Open spot. No drop needed.</li>"))}
      ${DH.waiverBrief(m)}${moveNumbers(fmt.note, rows)}
    </article>`;
  }).join("");

  DH.sourceLine = function (ctx, extra) {
    const when = ctx.fetched ? new Date(ctx.fetched).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
    const live = ctx.source === "live";
    return `<div class="sources"><span><span class="dot ${live ? "live" : ""}"></span>${live ? "Live from Sleeper" : `Sleeper snapshot from ${esc(when)}`}</span>
      <details class="srcs"><summary>Data sources</summary><ul>${extra.map((x) => `<li>${x}</li>`).join("")}</ul></details></div>`;
  };

  DH.warnBanner = (warns) => warns.length
    ? `<div class="banner"><span><strong>Some data couldn't be refreshed.</strong> The last good copy is in use. ${warns.map(esc).join(" · ")}</span></div>` : "";

  DH.summary = (cells) => `<div class="summary">${cells.map(([v, l]) => `<div><span class="big">${v}</span><span class="small muted">${l}</span></div>`).join("")}</div>`;

  // Small inline icons (stroke follows the text color, so they suit light and dark themes).
  const ICONS = {
    gear: '<svg class="icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
    info: '<svg class="icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>',
  };
  DH.icon = (name) => ICONS[name] || "";

  // The one-time Settings tip: dismissed once, everywhere (it syncs).
  if (typeof document !== "undefined") document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-tip-dismiss]");
    if (!b) return;
    DH.store.set("tipSettings", true);
    b.closest(".banner").remove();
  });

  // Section explanations live behind an info icon next to the heading: hover or focus shows them,
  // a tap toggles them (touch screens). Any ".section-head > p" rendered anywhere is converted.
  let tipSeq = 0;
  function tuckInfo(scope) {
    for (const p of scope.querySelectorAll(".section-head > p")) {
      const head = p.parentElement, h = head.querySelector("h2");
      if (!h) continue;
      const id = `tip-${++tipSeq}`;
      const tip = document.createElement("div");
      tip.className = "info-tip"; tip.id = id; tip.setAttribute("role", "tooltip");
      tip.append(...p.childNodes);
      p.replaceWith(tip);
      const b = document.createElement("button");
      b.type = "button"; b.className = "info"; b.setAttribute("aria-label", "About this section");
      b.setAttribute("aria-describedby", id); b.setAttribute("aria-expanded", "false");
      b.innerHTML = DH.icon("info");
      h.append(b);
    }
  }
  if (typeof document !== "undefined") {
    const start = () => {
      const main = document.getElementById("main");
      if (!main) return;
      tuckInfo(main);
      new MutationObserver(() => tuckInfo(main)).observe(main, { childList: true, subtree: true });
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
    const closeAll = (except) => {
      for (const h of document.querySelectorAll(".section-head.tip-open")) if (h !== except) {
        h.classList.remove("tip-open"); h.querySelector("button.info")?.setAttribute("aria-expanded", "false");
      }
    };
    document.addEventListener("click", (e) => {
      const b = e.target.closest && e.target.closest("button.info");
      if (!b) { if (!e.target.closest || !e.target.closest(".info-tip")) closeAll(null); return; }
      const head = b.closest(".section-head");
      closeAll(head);
      const open = head.classList.toggle("tip-open");
      b.setAttribute("aria-expanded", String(open));
    });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeAll(null); });
  }

  // Settings is reached from the link under your team name, so it isn't repeated in the tab bar.
  DH.subtabs = (ctx, tabs) => `<nav class="subtabs" aria-label="Sections">${tabs.filter((t) => t.id !== "settings").map((t) =>
    `<a href="#/${esc(ctx.id)}/${t.id}"${t.id === ctx.tab ? ' aria-current="page"' : ""}${t.icon ? ` class="has-icon tab-${t.id}"` : ""}>${t.icon ? DH.icon(t.icon) : ""}<span>${esc(t.label)}</span>${t.badge ? ` <span class="count">${esc(t.badge)}</span>` : ""}</a>`).join("")}</nav>`;

  /** Re-render, then put keyboard focus back on the control with this selector, if it still exists. */
  DH.refocus = function (selector) {
    const el = selector && document.querySelector(selector);
    if (el) el.focus();
  };
})(typeof window !== "undefined" ? window : globalThis);
