// Lock-In basketball (Sleeper's default NBA format): each starting slot counts ONE game a week. After a
// starter's game you may lock it in, until his next game starts; a locked player can't move slots; an
// unlocked starter counts his final game of the week, even a zero. This decides when to lock and whom to
// start each day. No DOM.
//
// A player's next game is modelled from his recent games (last 10 by default, scored with the league's
// settings), nudged by Sleeper's projection for that game (opponent, home/away, minutes), with a chance
// he doesn't play at all (injury, rest).
//
// Lock targets come from simulating the rest of the week a few hundred times, night by night on the real
// schedule: only open slots can take a game, one player per slot per night, players go in their
// positions before UTIL, each player locks when a game beats what he can expect from his own remaining
// games, and an unlocked slot ends with its player's final game. A player's target is the score where
// "lock it now" and "hold" come out even over those simulated weeks, so it reflects his own games left
// and form, how crowded your nights are, and what the slot is worth to the rest of your roster.
(function (root) {
  "use strict";

  // Chance a player suits up for a game, by Sleeper injury designation.
  const PLAYS = { Out: 0, IR: 0, Sus: 0, NA: 0, DNR: 0, COV: 0, Doubtful: 0.25, Questionable: 0.6, GTD: 0.75, DTD: 0.75 };
  const HEALTHY = 0.95; // rest days and late scratches
  const DEFAULTS = { nHist: 10, matchupWeight: 0.5, minHist: 4, runs: 400, seed: 20261020 };

  const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);

  /**
   * One game's points as a discrete distribution [{ v, p }].
   * hist: recent single-game points; proj: Sleeper's projection for this game (or null); play: chance he plays.
   */
  function gameDist(hist, proj, play, cfg = DEFAULTS) {
    let base = hist.slice(0, cfg.nHist);
    if (base.length < cfg.minHist) {
      // Too few games to have a shape: spread the projection (or what we have) around its middle.
      const mid = proj != null ? proj : mean(base);
      base = base.concat([0.6, 0.8, 1, 1.2, 1.4].map((f) => mid * f)).slice(0, Math.max(cfg.minHist, base.length + 5));
    }
    const m0 = mean(base);
    let scale = 1;
    if (proj != null && m0 > 0) scale = Math.pow(Math.min(1.25, Math.max(0.75, proj / m0)), cfg.matchupWeight);
    const w = play / base.length;
    const out = base.map((v) => ({ v: v * scale, p: w }));
    if (play < 1) out.push({ v: 0, p: 1 - play });
    return out;
  }
  const expected = (d) => d.reduce((s, x) => s + x.v * x.p, 0);
  const expMax = (d, h) => d.reduce((s, x) => s + Math.max(x.v, h) * x.p, 0);
  const cdf = (d, x) => d.reduce((s, y) => s + (y.v <= x ? y.p : 0), 0);

  /** Expected final score from holding through these upcoming games (in order); the last one is forced. */
  function holdValue(dists) {
    if (!dists.length) return null;
    let h = expected(dists[dists.length - 1]);
    for (let k = dists.length - 2; k >= 0; k--) h = expMax(dists[k], h);
    return h;
  }
  /** Chance at least one of these games scores more than x. */
  const beatChance = (dists, x) => 1 - dists.reduce((s, d) => s * cdf(d, x), 1);

  // Small seeded generator, so the same data always gives the same advice.
  function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function sample(d, u) {
    let c = 0;
    for (const x of d) { c += x.p; if (u < c) return x.v; }
    return d[d.length - 1].v;
  }

  /**
   * o: {
   *   slots: ["G", …],                    starting slots in order
   *   fits(pid, slot),
   *   players: { pid: {
   *     hist: [points…]                    recent single games, most recent first (this week's included)
   *     games: [{ date, opp, home, state: "done"|"live"|"upcoming", pts?, proj?, lineupEligible? }]   this week, in order
   *     injury,                            Sleeper designation or null
   *     slot: index | null                 where Sleeper has him right now (null = bench)
   *   } },
   *   locks: { slotIndex: { pid, pts } },  games already locked in
   *   today: "YYYY-MM-DD",
   *   cushion: points                      lock when within this many points of the target
   * }
   */
  function plan(o) {
    const cfg = { ...DEFAULTS, ...(o.cfg || {}) };
    const cushion = Math.max(0, Number(o.cushion) || 0);
    const scoreToLock = t => Math.max(0, Math.ceil((t - cushion - 1e-8) * 10) / 10);
    const lockedPids = new Set(Object.values(o.locks || {}).map((l) => String(l.pid)));
    const S = o.slots.length;
    const openIdx = o.slots.map((_, i) => i).filter((i) => !(o.locks || {})[i]);
    const info = {};

    for (const [pid, p] of Object.entries(o.players)) {
      if (lockedPids.has(pid)) continue;
      const play = PLAYS[p.injury] ?? HEALTHY;
      const games = p.games || [];
      const upcoming = games.filter((g) => g.state === "upcoming");
      // A current injury tag is the only availability evidence here. Do not assume a
      // recovery by the next game without source data giving a future availability estimate.
      const dists = upcoming.map((g) => gameDist(p.hist || [], g.proj ?? null, play, cfg));
      // holdFrom[k]: what holding is worth standing before upcoming game k (null once none are left).
      const holdFrom = dists.map((_, k) => holdValue(dists.slice(k))).concat([null]);
      // A finished game can still be locked until his next game starts.
      const doneIdx = games.map((g, i) => (g.state === "done" ? i : -1)).filter((i) => i >= 0);
      const lastDone = doneIdx.length ? doneIdx[doneIdx.length - 1] : -1;
      const next = games[lastDone + 1];
      const candidate = lastDone >= 0 && p.slot != null && games[lastDone].lineupEligible === true &&
        !games[lastDone].dnp && Number.isFinite(games[lastDone].pts) && (!next || next.state === "upcoming") ? games[lastDone] : null;
      const todayGame = upcoming.find((g) => g.date === o.today) || null;
      info[pid] = { pid, play, games, upcoming, dists, hold: holdFrom[0], holdFrom, means: dists.map(expected), candidate,
        todayGame, slot: p.slot, hist: (p.hist || []).slice(0, cfg.nHist) };
    }
    const pool = Object.keys(info);
    const ids = pool;
    const P = ids.length;
    const ix = Object.fromEntries(ids.map((id, i) => [id, i]));

    // Slots: how many of your players each one can take (UTIL takes anyone: keep it for last).
    const allIds = Object.keys(o.players);
    const flex = o.slots.map((sl) => allIds.filter((id) => o.fits(id, sl)).length);
    const fitsIx = ids.map((id) => o.slots.map((sl) => o.fits(id, sl)));
    const narrowFirst = o.slots.map((_, i) => i).sort((a, b) => flex[a] - flex[b]);
    const occupant = {};
    for (const id of pool) if (info[id].slot != null) occupant[info[id].slot] = id;

    // Nights left this week, in order.
    const days = [...new Set(pool.flatMap((id) => info[id].upcoming.map((g) => g.date)))].sort();
    const benchWithGames = ids.filter(id => info[id].slot == null && info[id].play > 0 && info[id].upcoming.length);
    const gameOn = ids.map((id) => days.map((d) => info[id].upcoming.findIndex((g) => g.date === d)));

    // Pre-drawn outcomes, shared by every variant (paired comparisons, little noise).
    const R = cfg.runs, rand = rng(cfg.seed);
    const draws = Array.from({ length: R }, () => ids.map((id) => info[id].dists.map((d) => sample(d, rand()))));

    // Value a feasible set of remaining players together, not each slot in isolation.
    // Holding each selected player in a distinct eligible slot makes his own
    // optimal-stopping value attainable without double-counting flexible players.
    // Cache because many simulation paths encounter the same open slots, players,
    // and remaining games. A future player may have several chances at a score.
    const futureCache = new Map();
    function futureValue(open, gone, k, omitPlayer = -1, omitSlot = -1) {
      const key = open.map((v, i) => v && i !== omitSlot ? 1 : 0).join("") + ":" +
        gone.map((v, p) => v || p === omitPlayer ? 1 : 0).join("") + ":" + k.join(",");
      if (futureCache.has(key)) return futureCache.get(key);
      const order = ids.map((id, p) => ({ p, value: info[id].holdFrom[k[p]] ?? 0 }))
        .filter(({ p, value }) => !gone[p] && p !== omitPlayer && value > 0)
        .sort((a, b) => b.value - a.value);
      const assigned = new Array(S).fill(-1);
      const place = (p, seen) => {
        for (const i of narrowFirst) {
          if (!open[i] || i === omitSlot || !fitsIx[p][i] || seen[i]) continue;
          seen[i] = true;
          if (assigned[i] < 0 || place(assigned[i], seen)) { assigned[i] = p; return true; }
        }
        return false;
      };
      let value = 0;
      for (const item of order) if (place(item.p, new Array(S).fill(false))) value += item.value;
      if (futureCache.size < 20000) futureCache.set(key, value);
      return value;
    }
    const futureCost = (p, slot, open, gone, k) => Math.max(0,
      futureValue(open, gone, k) - futureValue(open, gone, k, p, slot));

    /**
     * Expected rest-of-week points from the open slots under the policy, for one variant:
     *   drop: pid        he doesn't lock his finished game (hold)
     *   lockNow: { pid, slot }   he locks now (his points are counted outside; slot closed, he's gone)
     *   forced: { slot: pid }    locks you're making this morning (counted outside)
     *   tonight: { pid, mode: "hold" | "lock" }   he starts tonight; "hold" = tonight's game won't be locked,
     *                    "lock" = tonight's game is locked (counted outside: only the rest is measured)
     */
    function simulate(v = {}) {
      let sum = 0, sum2 = 0;
      const totals = new Float64Array(R);
      const open0 = new Array(S).fill(false);
      for (const i of openIdx) open0[i] = true;
      const removed0 = new Array(P).fill(false);
      const close = (open, i) => { if (i != null) open[i] = false; };
      if (v.lockNow) { close(open0, v.lockNow.slot); removed0[ix[v.lockNow.pid]] = true; }
      for (const [s, id] of Object.entries(v.forced || {})) { close(open0, Number(s)); if (id in ix) removed0[ix[id]] = true; }
      for (const id of v.without || []) removed0[ix[id]] = true;
      const tIx = v.tonight ? ix[v.tonight.pid] : -1;
      const tDay = v.tonight?.day ?? 0;
      const seenGame = [];
      for (let r = 0; r < R; r++) {
        const open = open0.slice(), gone = removed0.slice();
        const cand = ids.map((id, p) => (info[id].candidate && !gone[p] && id !== v.drop ? info[id].candidate.pts : null));
        const k = new Array(P).fill(0);
        // Passing on a lock isn't benching the player. The posted score remains
        // eligible as a fallback in the same slot until replaced by a later game or starter.
        let last = new Array(S).fill(null);
        for (let p = 0; p < P; p++) {
          const score = info[ids[p]].candidate?.pts, slot = info[ids[p]].slot;
          if (!gone[p] && score != null && slot != null && open[slot]) last[slot] = [p, score];
        }
        let total = 0;
        const lockInto = (p) => {
          const i = last.findIndex((row, j) => open[j] && row?.[0] === p && fitsIx[p][j]);
          if (i < 0) return -1;
          open[i] = false; gone[p] = true; last[i] = null;
          return i;
        };
        for (let d = 0; d < days.length; d++) {
          // Morning: lock anything that beats what his own remaining games are worth (or his last game).
          const order = [];
          for (let p = 0; p < P; p++) if (!gone[p] && cand[p] != null) order.push(p);
          order.sort((a, b) => cand[b] - cand[a]);
          for (const p of order) {
            const h = info[ids[p]].holdFrom[k[p]];
            const slot = last.findIndex((row, i) => open[i] && row?.[0] === p);
            // Two interchangeable slots can still be scarce when two better
            // players are coming. Compare the whole eligible future lineup.
            const opportunity = slot < 0 ? Infinity : futureCost(p, slot, open, gone, k);
            if (cand[p] >= opportunity - 1e-8 && (h == null || cand[p] >= h)) {
              const i = lockInto(p); if (i >= 0) total += cand[p];
            }
          }
          // Evening: seat tonight's players in open slots, best first, positions before UTIL.
          const playing = [];
          for (let p = 0; p < P; p++) if (!gone[p] && info[ids[p]].play > 0 && gameOn[p][d] >= 0) playing.push(p);
          playing.sort((a, b) => (b === tIx && d === tDay) - (a === tIx && d === tDay) || info[ids[b]].means[gameOn[b][d]] - info[ids[a]].means[gameOn[a][d]]);
          // Visit players in descending value and use augmenting paths to place each
          // into an eligible slot, without dropping a higher-valued player already seated.
          // Flex players can move to another eligible position to make room for specialists.
          const assigned = new Array(S).fill(-1);
          const place = (p, seen) => {
            for (const i of narrowFirst) {
              if (!open[i] || !fitsIx[p][i] || seen[i]) continue;
              seen[i] = true;
              if (assigned[i] === -1 || place(assigned[i], seen)) { assigned[i] = p; return true; }
            }
            return false;
          };
          for (const p of playing) {
            k[p] = gameOn[p][d] + 1;
            // A future game passes whether or not that player found a slot.
            if (!place(p, new Array(S).fill(false))) cand[p] = null;
          }
          for (let p = 0; p < P; p++) if (gameOn[p][d] >= 0) k[p] = gameOn[p][d] + 1;
          const seated = new Set(assigned.filter(p => p >= 0));
          const prior = last;
          last = prior.map((row, i) => {
            if (!row || !open[i]) return null;
            // A scored player who was displaced cannot be “locked” from the bench later.
            if (assigned[i] !== -1 || seated.has(row[0])) { cand[row[0]] = null; return null; }
            return row;
          });
          for (let i = 0; i < S; i++) {
            const p = assigned[i];
            if (p === -1) continue;
            const x = draws[r][p][gameOn[p][d]];
            last[i] = [p, x]; cand[p] = x;
            if (d === tDay && p === tIx) {
              seenGame.push(r);
              if (v.tonight.mode === "lock") { open[i] = false; gone[p] = true; last[i] = null; }
              cand[p] = null;
            }
          }

        }
        // End of the week: each open slot counts its player's final game.
        for (let s = 0; s < S; s++) if (open[s] && last[s]) total += last[s][1];
        totals[r] = total; sum += total; sum2 += total * total;
      }
      const m = sum / R;
      return { mean: m, sd: Math.sqrt(Math.max(0, sum2 / R - m * m)), totals, seenGame };
    }

    const lockedPts = Object.values(o.locks || {}).reduce((s, l) => s + (Number(l.pts) || 0), 0);

    // Win chance: your simulated final against the opponent's simulated finals (ties count half).
    const opp = o.oppTotals && o.oppTotals.length ? Float64Array.from(o.oppTotals).sort() : null;
    const beats = (t) => {
      let lo = 0, hi = opp.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (opp[m] < t) lo = m + 1; else hi = m; }
      let eq = lo; while (eq < opp.length && opp[eq] === t) eq++;
      return (lo + (eq - lo) / 2) / opp.length;
    };
    const winChance = (totals, add) => { let w = 0; for (const t of totals) w += beats(t + add); return w / totals.length; };
    const goal = o.goal === "points" || !opp ? "points" : "win";
    /**
     * The lock target from the two simulated futures: hold (he stays unlocked) and rest (his slot is closed;
     * his score is added outside). By points: where the averages meet. By win chance: the smallest score that
     * makes locking win at least as often as holding, unless the matchup is decided either way, when the
     * points target applies.
     */
    function targetFor(hold, rest, base) {
      const byPoints = Math.max(0, hold.mean - rest.mean);
      if (goal !== "win") return byPoints;
      const pHold = winChance(hold.totals, base);
      const lo0 = winChance(rest.totals, base), hi0 = winChance(rest.totals, base + 150);
      if (hi0 - lo0 < 0.02 || pHold < 0.02 || pHold > 0.98) return byPoints;
      if (lo0 >= pHold) return 0;
      if (hi0 < pHold) return 150;
      let lo = 0, hi = 150;
      for (let it = 0; it < 24; it++) { const m = (lo + hi) / 2; if (winChance(rest.totals, base + m) >= pHold) hi = m; else lo = m; }
      return hi;
    }

    // Compare the current position and genuinely empty eligible alternatives.
    // Moving between starting positions is allowed; moving through the bench or
    // assuming a chained swap through a starter is not.
    function legalLockSlots(id, forced) {
      const from = info[id].slot, p = ix[id], types = new Set([o.slots[from]]);
      const choices = [from];
      for (const i of narrowFirst) {
        if (!openIdx.includes(i) || i in forced || occupant[i] || !fitsIx[p][i] || types.has(o.slots[i])) continue;
        types.add(o.slots[i]); choices.push(i);
      }
      return choices;
    }

    // ---- Lock decisions: starters in an open slot with a finished game still lockable.
    const decisions = [], forced = {};
    let forcedPtsNow = 0;
    // Evaluate later locks conditionally on the earlier recommendations in this same plan.
    for (const id of pool.slice().sort((a, b) => (info[b].candidate?.pts ?? -Infinity) - (info[a].candidate?.pts ?? -Infinity))) {
      const p = info[id], c = p.candidate;
      if (!c || p.slot == null || !openIdx.includes(p.slot)) continue;
      const x = c.pts;
      const beatHist = p.hist.filter((v) => v > x).length;
      const basePts = lockedPts + forcedPtsNow;
      const holding = simulate({ forced, drop: id });
      const choices = legalLockSlots(id, forced).map(slot => ({
        slot, result: simulate({ forced, lockNow: { pid: id, slot } }),
      }));
      const current = choices[0];
      for (const c of choices) c.win = goal === "win" ? winChance(c.result.totals, basePts + x) : 0;
      // Pick a meaningfully better slot; in a tie preserve the broadest empty
      // slot, but don't move through equally flexible slots just for cosmetics.
      const bestWin = Math.max(...choices.map(c => c.win));
      const contenders = choices.filter(c => bestWin - c.win < 0.01);
      const bestRest = Math.max(...contenders.map(c => c.result.mean));
      const equivalent = contenders.filter(c => bestRest - c.result.mean < 0.5);
      equivalent.sort((a, b) => flex[a.slot] - flex[b.slot] ||
        Number(a !== current) - Number(b !== current) || a.slot - b.slot);
      const { slot: lockSlot, result: locking } = equivalent[0];
      const base = { pid: id, slot: p.slot, lockSlot, game: c, x, hold: p.hold, left: p.upcoming.length, beatHist, nHist: p.hist.length };
      const pBeat = p.hold == null ? 0 : beatChance(p.dists, x);
      const byPoints = holding.mean - locking.mean;
      const winTarget = targetFor(holding, locking, basePts);
      // Attribute a competing bench option by removing it from BOTH futures.
      // A high projection alone doesn't matter if he can start elsewhere anyway.
      let benchAlternative = null, benchPressure = false;
      if (!o.opponent && byPoints > x + 0.25) {
        const allBench = benchWithGames.filter(q => !Object.values(forced).includes(q) &&
          openIdx.some(i => !(i in forced) && fitsIx[ix[q]][i]));
        if (allBench.length) {
          const holdWithout = simulate({ forced, drop: id, without: allBench }).mean;
          const lockWithout = simulate({ forced, lockNow: { pid: id, slot: lockSlot }, without: allBench }).mean;
          benchPressure = byPoints - (holdWithout - lockWithout) >= 1;
        }
        const bench = allBench.sort((a, b) =>
          Number(o.fits(b, o.slots[lockSlot])) - Number(o.fits(a, o.slots[lockSlot])) || info[b].hold - info[a].hold).slice(0, 3);
        for (const q of bench) {
          const without = [q];
          const noBenchHold = simulate({ forced, drop: id, without }).mean;
          const noBenchLock = simulate({ forced, lockNow: { pid: id, slot: lockSlot }, without }).mean;
          const impact = byPoints - (noBenchHold - noBenchLock);
          if (impact >= 1 && (!benchAlternative || impact > benchAlternative.impact)) {
            benchAlternative = { pid: q, game: info[q].upcoming[0], impact };
          }
        }
      }
      // The simulation is a heuristic, not proof of the best possible plan.
      // Don't let a low simulated marginal target undercut an attainable
      // alternative lineup of future games. Keep the user's cushion for ordinary
      // decisions, but not when it would sacrifice an available better bench option.
      const open = o.slots.map((_, i) => openIdx.includes(i) && !(i in forced));
      const gone = ids.map(q => Object.values(forced).includes(q));
      const floor = futureCost(ix[id], lockSlot, open, gone, new Array(P).fill(0));
      if (floor > (p.hold ?? 0) + 0.25 && floor > x + 0.25) benchPressure = true;
      const protect = benchAlternative || benchPressure;
      // In win mode, taking a safe score rather than chasing upside is
      // legitimate with a lead. Preserve that choice unless it sacrifices a
      // better competing lineup option. Points mode always protects the floor.
      const target = Math.max(goal === "points" || protect ? floor : 0, protect ? Math.max(winTarget, byPoints + cushion) : winTarget);
      const lockAt = Math.max(scoreToLock(target), protect ? scoreToLock(floor + cushion) : 0);
      const own = p.hold == null || x >= p.hold ? "lock" : "hold";
      const rec = x + 1e-8 >= lockAt ? "lock" : "hold";
      const close = rec === "lock" && x < target;
      Object.assign(base, { lockAt, benchAlternative, benchPressure });
      base.moveFrom = lockSlot !== p.slot ? p.slot : null;
      base.swapWith = null; // Never infer a safe chained swap through an occupied starter.
      if (rec === "lock") { forced[lockSlot] = id; forcedPtsNow += x; }
      if (p.hold == null) {
        const instead = rec === "hold" ? pool.filter((q) => q !== id && info[q].upcoming.length && o.fits(q, o.slots[p.slot]))
          .sort((a2, b2) => (info[b2].hold || 0) - (info[a2].hold || 0))[0] || null : null;
        decisions.push({ ...base, rec, own, pBeat: 0, target, close, why: rec === "lock" ? "last" : "replace", instead: benchAlternative?.pid || instead });
        continue;
      }
      // When the slot is what's being saved: the bench player most likely to use it.
      const instead = rec === "hold" && own === "lock"
        ? pool.filter((q) => q !== id && info[q].upcoming.length && o.fits(q, o.slots[p.slot]))
          .sort((a, b) => (info[b].hold || 0) - (info[a].hold || 0))[0] || null : null;
      decisions.push({ ...base, rec, own, pBeat, target, close, why: close ? "cushion" : benchAlternative || rec !== own ? "slots" : "odds", instead: benchAlternative?.pid || instead });
    }
    decisions.sort((a, b) => (a.rec === b.rec ? b.x - a.x : a.rec === "lock" ? -1 : 1));
    // Today's lineup excludes slots recommended for locking in the same ordered plan.
    const openToday = openIdx.filter(i => !(i in forced));
    const lockingIds = new Set(Object.values(forced));
    // Preview a target at each player's next game. The paired futures must both
    // seat that player; otherwise adding an imaginary locked score overstates it.
    const tonight = {}, nextTargets = {};
    for (const id of pool) {
      const p = info[id], g = p.upcoming[0];
      if (!g || p.play <= 0 || lockingIds.has(id) || !openToday.some(i => fitsIx[ix[id]][i])) continue;
      const day = days.indexOf(g.date);
      if (g.date !== o.today && !o.rosterTargets) continue;
      const d = p.dists[0], base = lockedPts + forcedPtsNow;
      const holdGame = simulate({ forced, tonight: { pid: id, day, mode: "hold" } });
      const lockGame = simulate({ forced, tonight: { pid: id, day, mode: "lock" } });
      const seen = lockGame.seenGame;
      if (!seen.length || holdGame.seenGame.length !== seen.length) continue;
      const conditional = totals => ({
        totals: seen.map(i => totals[i]),
        mean: seen.reduce((sum, i) => sum + totals[i], 0) / seen.length,
      });
      const h = conditional(holdGame.totals), l = conditional(lockGame.totals);
      const target = Math.max(targetFor(h, l, base), h.mean - l.mean);
      const lockAt = scoreToLock(target);
      const option = d.reduce((sum, x) => sum + Math.max(0, x.v - target) * x.p, 0);
      const t = { target, lockAt, game: g, option, dist: d, left: p.upcoming.length - 1, conditional: seen.length < R };
      nextTargets[id] = t;
      if (g.date === o.today) tonight[id] = t;
    }
    // Who gets tonight's open slots: the most to gain, seated in their positions before UTIL, else left in place.
    const chosen = pickSeats(openToday, Object.keys(tonight), (id) => tonight[id].option + 1e-3);
    const lineup = seat(openToday, chosen, (id, i) => (info[id].slot === i ? 0.3 : 0) - flex[i] / Math.max(1, ...flex)) || {};
    const startNow = Object.entries(lineup).map(([i, id]) => ({ slot: Number(i), pid: id, option: tonight[id].option, already: info[id].slot === Number(i) }));
    const placed = new Set(Object.values(lineup));
    const benchPlaying = Object.keys(tonight).filter((id) => !placed.has(id)).sort((a, b) => tonight[b].option - tonight[a].option);
    const idleInSlot = openToday.filter((i) => !lineup[i]);
    const targets = {};
    for (const id of Object.values(lineup)) {
      const t = tonight[id];
      const { target, lockAt } = t;
      targets[id] = { target, lockAt, pReach: t.dist.reduce((sum, x) => sum + (x.v >= lockAt ? x.p : 0), 0), left: t.left };
    }

    // ---- Projected final: locked points, today's locks, and the simulated rest of the week.
    const forcedPts = forcedPtsNow;
    const restOfWeek = simulate({ forced });
    // A rough value per player for display: his lockable score or what holding is worth, whichever is more.
    for (const id of pool) {
      const p = info[id];
      p.value = p.candidate ? (p.hold == null ? p.candidate.pts : Math.max(p.candidate.pts, p.hold)) : p.hold || 0;
    }
    return {
      info, openIdx, decisions, lockedPts, nextTargets,
      today: { lineup, startNow, benchPlaying, idleInSlot, openToday, lockingNow: forced, targets, tonight },
      goal,
      projected: { locked: lockedPts, open: forcedPts + restOfWeek.mean, total: lockedPts + forcedPts + restOfWeek.mean, sd: restOfWeek.sd,
        totals: Array.from(restOfWeek.totals, (t) => t + lockedPts + forcedPts),
        winProb: opp ? winChance(restOfWeek.totals, lockedPts + forcedPts) : null },
    };

    /** Pick up to |slots| players for these slots maximizing the sum of val (exact assignment over slots). */
    function pickSeats(slotIdx, cands, val) {
      const best = seat(slotIdx, [], () => 0);
      // Greedy by value with a feasibility check; slots are few, so try adding in value order.
      const order = cands.slice().sort((a, b) => val(b) - val(a));
      let picked = [];
      for (const id of order) {
        if (picked.length >= slotIdx.length) break;
        if (seat(slotIdx, picked.concat(id), () => 0)) picked = picked.concat(id);
      }
      return best ? picked : [];
    }
    /** Seat every id in a distinct slot, maximizing the sum of pref(id, slot); null if they can't all fit. */
    function seat(slotIdx, list, pref) {
      const n = slotIdx.length;
      let dp = new Map([[0, { v: 0, seats: [] }]]);
      for (const id of list) {
        const next = new Map();
        for (const [mask, st] of dp) for (let j = 0; j < n; j++) {
          if (mask & (1 << j) || !o.fits(id, o.slots[slotIdx[j]])) continue;
          const nm = mask | (1 << j), val = st.v + pref(id, slotIdx[j]);
          if (!next.has(nm) || next.get(nm).v < val) next.set(nm, { v: val, seats: st.seats.concat([[slotIdx[j], id]]) });
        }
        if (!next.size) return null;
        dp = next;
      }
      let best = null;
      for (const st of dp.values()) if (!best || st.v > best.v) best = st;
      return Object.fromEntries(best.seats);
    }
  }

  /**
   * Infer a lock when Sleeper still credits a unique older game after a later played game finishes.
   * A running score and the matchup feed can lag each other; do not infer from a live game alone. starters: pid per slot; points: Sleeper's
   * starters_points; gamesOf(pid): his games this week in order, as in plan(). -> { slot: { pid, pts, date } }
   */
  // Sleeper credits a completed game only if the player was started for it.
  // Zero alone is not evidence (the feed also reports it for an unscored slot).
  function creditedGame(games, points) {
    if (!Number.isFinite(points) || !points) return null;
    const latest = games.findLastIndex(g => g.state === "done");
    if (latest < 0 || games.slice(latest + 1).some(g => g.state !== "upcoming")) return null;
    const g = games[latest];
    return !g.dnp && Number.isFinite(g.pts) && Math.abs(g.pts - points) < 0.15 ? g : null;
  }

  function detectLocks(starters, points, gamesOf) {
    const out = {};
    starters.forEach((id, i) => {
      if (!id || !Number.isFinite(points[i]) || !points[i]) return;
      const games = gamesOf(id) || [];
      const matches = games.filter(g => g.state === "done" && !g.dnp && Number.isFinite(g.pts) && Math.abs(g.pts - points[i]) < 0.15);
      // If a newer completed game earned the same points, the snapshot does not prove a lock.
      if (matches.length !== 1) return;
      const g = matches[0], later = games.slice(games.indexOf(g) + 1);
      // A DNP or live feed does not distinguish the last credited score changing from it being locked.
      if (later.some(x => x.state === "done" && !x.dnp && Number.isFinite(x.pts) && Math.abs(x.pts - points[i]) >= 0.15))
        out[i] = { pid: id, pts: g.pts, date: g.date, auto: true };
    });
    return out;
  }

  function lockEvidence(starters, points, gamesOf, marked = {}) {
    const inferred = detectLocks(starters, points, gamesOf);
    const locks = {}, uncertain = [];
    starters.forEach((id, i) => {
      if (!id) return;
      const games = gamesOf(id) || [];
      const pts = points[i], local = marked[i];
      const finished = games.filter(g => g.state === "done" && !g.dnp && Number.isFinite(g.pts));
      const matching = finished.filter(g => Number.isFinite(pts) && Math.abs(g.pts - pts) < 0.15);
      const same = local && String(local.pid) === String(id) && Number.isFinite(local.pts);
      const exact = same && local.gid && finished.find(g => String(g.gid) === String(local.gid));
      const legacy = same && !local.gid ? finished.filter(g => g.date === local.date && Math.abs(g.pts - local.pts) < 0.15) : [];
      // The recorded game wins over the public points for this slot. Refresh
      // corrections only from the same game; never substitute a later game's box score.
      const savedGame = exact || (legacy.length === 1 ? legacy[0] : null);
      const persisted = same && local.gid && local.recordedAt && /^\d{4}-\d{2}-\d{2}$/.test(local.date || "");
      if (savedGame || persisted) {
        locks[i] = savedGame ? { ...local, pts: savedGame.pts, date: savedGame.date } : local;
        delete inferred[i];
      } else if ((Number.isFinite(pts) && pts !== 0) || matching.length) {
        uncertain.push({ slot: i, pid: id, points: pts, game: matching.length === 1 ? matching[0] : null });
      }
    });
    // Matching an older game is a clue, not enough to close a user's slot.
    return { locks, inferred, uncertain };
  }

  const api = { plan, detectLocks, lockEvidence, creditedGame, gameDist, holdValue, beatChance, expected, PLAYS, DEFAULTS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.LockIn = api;
})(typeof window !== "undefined" ? window : globalThis);
