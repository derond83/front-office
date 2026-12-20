// Private, explicit snapshots. Separate origin key; never passed to the settings sync worker.
(function (root) {
  "use strict";
  const KEY = "front-office.private-decisions.v1";
  const LIMIT = 300;
  const text = (x) => typeof x === "number" || typeof x === "string" ? String(x) : "";
  const finite = (x) => typeof x === "number" && Number.isFinite(x);
  const copySlots = (xs) => (xs || []).map(id => id == null || String(id) === "0" ? null : text(id));
  const iso = (x) => new Date(x).toISOString();

  function snapshot(o, now = Date.now()) {
    if (!["nfl", "nba"].includes(o.sport) || !/^\d+$/.test(text(o.league)) || !/^\d+$/.test(text(o.roster)) ||
        !Number.isInteger(o.season) || !Number.isInteger(o.week) || o.week < 1 ||
        !finite(o.checkedAt) || o.checkedAt > now || now - o.checkedAt >= 60000 ||
        (finite(o.expiresAt) && now >= o.expiresAt)) return null;
    const row = { schema: 1, sport: o.sport, league: text(o.league), roster: text(o.roster),
      season: o.season, week: o.week, version: text(o.version), recordedAt: iso(now), checkedAt: iso(o.checkedAt) };
    if (o.sport === "nfl") {
      const slots = (o.slots || []).map(text);
      const set = copySlots(o.set), app = copySlots(o.app), baseline = copySlots(o.baseline);
      if (!slots.length || [set, app, baseline].some(xs => xs.length !== slots.length) || !finite(o.projectedGain)) return null;
      const candidates = (o.candidates || []).filter(x => text(x.id) && finite(x.raw) && finite(x.adjusted)).map(x => ({
        id: text(x.id), raw: x.raw, adjusted: x.adjusted, injury: text(x.injury),
        fits: (x.fits || []).filter(Number.isInteger),
      }));
      return { ...row, slots, set, app, baseline, projectionAt: text(o.projectionAt), candidates,
        fixed: (o.fixed || []).filter(Number.isInteger), projectedGain: o.projectedGain };
    }
    const decisions = (o.decisions || []).filter(d => text(d.pid) && text(d.game) && finite(d.points) &&
      finite(d.target) && ["lock", "hold"].includes(d.app) && ["lock", "hold"].includes(d.baseline)).map(d => ({
        pid: text(d.pid), game: text(d.game), nextGame: text(d.nextGame), slot: d.slot,
        points: d.points, target: d.target, nextExpected: finite(d.nextExpected) ? d.nextExpected : null, app: d.app, baseline: d.baseline, isolated: d.isolated === true,
      }));
    return decisions.length ? { ...row, decisions } : null;
  }

  function journal(storage) {
    function read() {
      const raw = storage.getItem(KEY);
      if (raw == null) return [];
      const rows = JSON.parse(raw);
      if (!Array.isArray(rows)) throw new Error("Unreadable journal");
      return rows;
    }
    return {
      read,
      add(data, now) {
        const row = snapshot(data, now);
        if (!row) return "stale";
        const rows = read();
        // Keep the first capture for a specific decision, never overwrite it with hindsight.
        const sameWeek = x => [x.sport, x.league, x.roster, x.season, x.week].join(":") ===
          [row.sport, row.league, row.roster, row.season, row.week].join(":");
        if (row.sport === "nba") {
          const prior = new Set(rows.filter(sameWeek).flatMap(x => x.decisions || []).map(d => d.pid + ":" + d.game));
          row.decisions = row.decisions.filter(d => !prior.has(d.pid + ":" + d.game));
          if (!row.decisions.length) return "duplicate";
        } else if (rows.some(x => sameWeek(x) && JSON.stringify(x.set) === JSON.stringify(row.set)
          && JSON.stringify(x.app) === JSON.stringify(row.app) && JSON.stringify(x.baseline) === JSON.stringify(row.baseline) &&
          x.version === row.version)) return "duplicate";
        if (rows.length >= LIMIT) return "full";
        storage.setItem(KEY, JSON.stringify(rows.concat(row)));
        return "saved";
      },
      clear() { storage.removeItem(KEY); },
    };
  }

  const api = { KEY, snapshot, journal };
  if (typeof module !== "undefined" && module.exports) { module.exports = api; return; }
  const DH = root.DH, doc = root.document;
  if (!DH || !doc) return;
  const panels = new WeakMap();
  DH.privateDecisionPanel = (ctx, data) => {
    if (!ctx.el || (ctx.teamGuessed && data)) return "";
    if (data) panels.set(ctx.el, { ...data, league: ctx.id, roster: ctx.rosterId, version: DH.version });
    let count = 0;
    try { count = journal(root.localStorage).read().length; } catch (_) { /* action reports storage error */ }
    return `<details class="private-decision-log" data-fo-decision-panel><summary>Private decision log</summary>
      <p class="small muted">Only records when you click. Stays in this browser, not in settings sync. An export contains private league and lineup data.</p>
      ${data ? '<button type="button" class="linklike" data-fo-decisions="record">Record this advice</button>' : ""}
      <button type="button" class="linklike" data-fo-decisions="export">Export JSON</button>
      <button type="button" class="linklike" data-fo-decisions="clear">Clear log</button>
      <p class="small muted" role="status">${count} saved</p></details>`;
  };
  doc.addEventListener("click", e => {
    const btn = e.target.closest?.("[data-fo-decisions]");
    if (!btn) return;
    const status = btn.closest("[data-fo-decision-panel]").querySelector('[role="status"]');
    try {
      const db = journal(root.localStorage);
      if (btn.dataset.foDecisions === "record") {
        let el = btn.parentElement;
        while (el && !panels.has(el)) el = el.parentElement;
        const data = el && panels.get(el);
        if (!data) { status.textContent = "Refresh the matchup before recording."; return; }
        const result = db.add(data);
        status.textContent = ({ saved: "Recorded on this device.", stale: "Refresh the matchup before recording.",
          duplicate: "This advice is already recorded.", full: "Log is full. Export and clear it before recording more." })[result];
      } else if (btn.dataset.foDecisions === "export") {
        const rows = db.read();
        if (!rows.length) { status.textContent = "No decisions to export yet."; return; }
        const url = root.URL.createObjectURL(new Blob([JSON.stringify(rows, null, 2)], { type: "application/json" }));
        const a = doc.createElement("a");
        a.href = url; a.download = "front-office-private-decisions.json"; a.click();
        root.setTimeout(() => root.URL.revokeObjectURL(url), 1000);
        status.textContent = "Exported. Keep the file private.";
      } else if (btn.dataset.foDecisions === "clear" && root.confirm("Clear the private decision log on this device?")) {
        db.clear(); status.textContent = "Log cleared.";
      }
    } catch (_) { status.textContent = "Couldn’t access the private log in this browser."; }
  });
})(typeof window !== "undefined" ? window : globalThis);
