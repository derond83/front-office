// Trade suggestions, shared by both sports. Each sport's analysis supplies values, positions,
// starter strength and needs; this file only searches and judges trades. No DOM.
//
// A trade is suggested only when it works for both sides:
//   - fair on market value: neither side gives up more than `tolerance` of what it gets back, with a
//     premium for the best player in an uneven (2-for-1) deal, as trade calculators like KTC apply;
//   - it fills a need for the other team: their starters improve, at a position where they're thin;
//   - it gives you something concrete: your starters (and first backups) improve, or you gain a clear
//     amount of market value;
//   - it keeps your roster in shape: it doesn't thin a position where you're already at or below
//     target, or pile onto one where you're already full (unless the newcomer would start).
// A non-starter at a position where you'd be over target counts at a discount, so a fourth QB in a
// one-QB league isn't "worth" his full market value to you, and trading surplus away costs you less.
// Suggestions are ranked by your gain, with a nudge toward deals the other side will like more.
(function (root) {
  "use strict";

  const DEFAULTS = {
    tolerance: 0.10, // the most market value either side may give up, as a share of what it gets back
    premium: 1.35,   // >1 makes one great player worth more than two good ones adding up to the same
    valueWeight: 0.5, // how much market value counts next to starter strength in each side's gain
    minValueGain: 0, // smallest market-value gain that counts as a benefit on its own (sport's units)
    minValueShare: 0.10, // ...and as a share of what you give, when your starters don't improve
    surplus: 0.5,    // what a non-starter beyond your target at his position is worth to you
    depthWeight: 0.35, // weight of your first backup at each position, next to your starters
    appeal: 0.2,     // weight of the other side's gain when ranking
    perPartner: 2,   // suggestions per trade partner
    perPlayer: 2,    // suggestions that offer the same player of yours
    max: 10,
    maxMarketLoss: 0.05, // conservative initial limits; validate with historical decisions, not win claims
    shallowLoss: 0.08,
    meaningfulNow: 0.025, // relative improvement in the best currently available lineup
    youngValueShare: 0.30,
    veteranShare: 0.60,
    youthPremium: 0.10,
    pool: 14,        // players per side considered (by value)
  };

  // Age is a guardrail, not an extra blanket discount on already age-aware dynasty prices.
  // A cheaper older player can be a good trade; paying full price with valuable youth requires
  // stronger evidence. Sports supply development/veteran phases by position.
  function horizonBalance(o, {give,get,drops=[],before,after,top=1,dynastyGain=0}, options={}) {
    const cfg={...DEFAULTS,...options}, paid=give.concat(drops), payment=paid.reduce((s,id)=>s+o.value(id),0);
    const received=get.reduce((s,id)=>s+o.value(id),0), marketDelta=received-payment;
    const signedShare=payment>0 ? marketDelta/payment : 0;
    const agesKnown=paid.concat(get).every(id=>!!o.phase(id));
    const youth=paid.filter(id=>o.phase(id)==="young" && o.value(id)>=cfg.youngValueShare*top);
    const veterans=get.filter(id=>o.phase(id)==="veteran");
    const veteranWeight=received>0 ? veterans.reduce((s,id)=>s+o.value(id),0)/received : 0;
    const youthRisk=youth.length>0 && veteranWeight>=cfg.veteranShare &&
      (youth.length>=2 || Math.max(...get.map(o.value))<0.60*top);
    const currentKnown=paid.concat(get).every(id=>Number.isFinite(o.current(id))) &&
      before.filter(id=>o.value(id)>0 && Number.isFinite(o.current(id))).length >=
      0.8*before.filter(id=>o.value(id)>0).length;
    const nowBefore=o.nowStrength(before), nowAfter=o.nowStrength(after);
    const nowGain=nowAfter-nowBefore;
    const nowShare=currentKnown && nowBefore>0 && Number.isFinite(nowGain) ? nowGain/nowBefore : null;
    const strongest=get.length===1 && give.length>=2 && o.value(get[0])>Math.max(...give.map(o.value));
    const shallow=o.slots>0 && (o.capacity-o.slots)/o.slots<=1;
    const lossCap=strongest && shallow ? cfg.shallowLoss : cfg.maxMarketLoss;
    const futureGain=Number.isFinite(dynastyGain) && dynastyGain>1e-8;
    let reason=null;
    if (youthRisk && (!futureGain || signedShare < cfg.youthPremium)) reason="valuable youth for veterans without enough long-term return";
    else if (marketDelta < -1e-8 && (!agesKnown || nowShare==null || nowShare<cfg.meaningfulNow ||
      !futureGain || -signedShare>lossCap || (youth.length && veteranWeight>=cfg.veteranShare))) reason="market loss lacks a sufficient present and dynasty lineup upgrade";
    else if (nowShare!=null && nowShare < -cfg.meaningfulNow && signedShare<cfg.minValueShare) reason="near-term lineup loss without a clear market gain";
    else if (shallow && dynastyGain < -1e-8 && (nowShare==null || nowShare < cfg.meaningfulNow) &&
      signedShare < cfg.minValueShare) reason="shallow-league dynasty starter loss without meaningful current or market gain";
    else if (dynastyGain < -1e-8 && nowShare!=null && nowShare < -1e-8 &&
      (shallow || signedShare<Math.max(0.20,cfg.minValueShare))) reason="both lineups weaken without exceptional future value";
    return {allowed:!reason,reason,marketDelta,marketShare:signedShare,nowGain,nowShare,
      nowLabel:o.nowLabel,youthRisk,youth,veterans,lossCap,dynastyGain,shallow,strongest};
  }

  /**
   * opts:
   *   me, partners       { id, active: [ids], limit }   active rosters (taxi/IR excluded) and how many
   *                      players that roster can hold
   *   value(id)          market value (the scale trades are judged on)
   *   strength(ids)      total starter strength of a roster, in the same units as value
   *   groupStrength(ids) { group: strength }      for explaining where a roster improves
   *   backupStrength(ids) optional separate, legal backup assignment on the same value scale
   *   needs(ids)         { group: 0..1 }          positional need
   *   groupsOf(id)       positions a player counts at
   *   tradeable(id)      can this player be in a trade at all
   *   offerable(id)      can you offer this player (not locked)
   *   targets            { group: players }       how many you aim to carry at each position
   *   starters           { group: count }         starters per team at each position (may be fractional)
   */
  function suggest(o) {
    const cfg = { ...DEFAULTS, ...(o.options || {}) };
    const top = Math.max(1, ...o.me.active.concat(...o.partners.map((p) => p.active)).map(o.value));
    const eff = (ids) => ids.reduce((s, id) => s + top * Math.pow(Math.max(0, o.value(id)) / top, cfg.premium), 0);
    const raw = (ids) => ids.reduce((s, id) => s + o.value(id), 0);
    const pool = (ids, ok) => ids.filter((id) => o.tradeable(id) && ok(id) && o.value(id) > 0)
      .sort((a, b) => o.value(b) - o.value(a)).slice(0, cfg.pool);

    // After a trade a side keeps its roster legal by releasing its least valuable player(s).
    function settle(ids, limit, protect, keepFor) {
      const out = ids.slice(), dropped = [];
      while (out.length > limit) {
        const cut = out.filter((id) => !protect.has(id) && keepFor(id))
          .sort((a, b) => o.value(a) - o.value(b))[0];
        if (!cut) return null;
        out.splice(out.indexOf(cut), 1);
        dropped.push(cut);
      }
      return { ids: out, dropped };
    }

    // ---------- Your side: roster shape, depth, surplus ----------
    const groups = Object.keys(o.targets || {});
    const depth = (ids, g) => ids.filter((id) => o.groupsOf(id).includes(g)).length;
    // Your first backup at each position, counted at a reduced weight next to your starters.
    const backups = (ids) => groups.reduce((s, g) => {
      const vals = ids.filter((id) => o.groupsOf(id).includes(g)).map(o.value).sort((a, b) => b - a);
      return s + (vals[Math.ceil((o.starters || {})[g] || 0)] || 0);
    }, 0);
    const myStrength = (ids) => o.strength(ids) + cfg.depthWeight * (o.backupStrength || backups)(ids);
    const starts = (ids, id) => o.strength(ids) - o.strength(ids.filter((x) => x !== id)) > 1e-9;
    // What a player is worth to you on a given roster: full value, or a discount if he's surplus there.
    const worth = (id, ids) => {
      const extra = !starts(ids, id) && o.groupsOf(id).length > 0 &&
        o.groupsOf(id).every((g) => depth(ids, g) > (o.targets[g] ?? Infinity));
      return o.value(id) * (extra ? cfg.surplus : 1);
    };
    // Position counts that change, and whether the change hurts your roster's shape.
    function shape(before, after, gainAt) {
      const changes = [];
      for (const g of groups) {
        const b = depth(before, g), a = depth(after, g), t = o.targets[g];
        if (a === b) continue;
        if (a < b && a < t) return { bad: `leaves you thin at ${g}` };
        if (a > b && b >= t && !(gainAt[g] > 1e-9)) return { bad: `piles onto ${g}` };
        changes.push({ group: g, before: b, after: a, target: t });
      }
      return { changes };
    }

    const myStarterBase = o.strength(o.me.active), myBase = myStrength(o.me.active), myGroups = o.groupStrength(o.me.active);
    const myGive = pool(o.me.active, o.offerable);
    const found = [];

    for (const partner of o.partners) {
      const theirBase = o.strength(partner.active), theirGroups = o.groupStrength(partner.active);
      const theirNeeds = o.needs(partner.active);
      const theirGive = pool(partner.active, () => true);
      const shapes = [];
      for (const g of myGive) for (const t of theirGive) shapes.push([[g], [t]]);
      for (let i = 0; i < myGive.length; i++) for (let j = i + 1; j < myGive.length; j++) for (const t of theirGive) shapes.push([[myGive[i], myGive[j]], [t]]);
      for (const g of myGive) for (let i = 0; i < theirGive.length; i++) for (let j = i + 1; j < theirGive.length; j++) shapes.push([[g], [theirGive[i], theirGive[j]]]);

      for (const [give, get] of shapes) {
        // Fair on market value, both ways (a quick check first, then counting any forced drops:
        // a player a side must release to make room is part of what that side pays).
        const eGive = eff(give), eGet = eff(get);
        if (eGive < eGet * (1 - cfg.tolerance) || eGet < eGive * (1 - cfg.tolerance)) continue;

        const mine = settle(o.me.active.filter((id) => !give.includes(id)).concat(get), o.me.limit, new Set(get), o.offerable);
        const theirs = settle(partner.active.filter((id) => !get.includes(id)).concat(give), partner.limit, new Set(give), () => true);
        if (!mine || !theirs) continue;
        const theyGet = eGive - eff(theirs.dropped), iGet = eGet - eff(mine.dropped);
        if (theyGet < eGet * (1 - cfg.tolerance) || iGet < eGive * (1 - cfg.tolerance)) continue;

        // Their starters must improve by something they'd notice.
        const theirGain = o.strength(theirs.ids) - theirBase;
        if (theirGain < 0.03 * raw(give)) continue;
        // ...at a position where they're thin.
        const fills = [...new Set(give.flatMap(o.groupsOf))].filter((g) => (theirNeeds[g] || 0) >= 0.15);
        if (!fills.length) continue;

        // Your roster must stay in shape.
        const afterMine = o.groupStrength(mine.ids);
        const gainAt = Object.fromEntries(Object.keys(afterMine).map((g) => [g, afterMine[g] - (myGroups[g] || 0)]));
        const myShape = shape(o.me.active, mine.ids, gainAt);
        if (myShape.bad) continue;

        const myGain = myStrength(mine.ids) - myBase;
        // Value to you: what you get on your new roster minus what you give (and release) on your current one.
        const myValue = get.reduce((s, id) => s + worth(id, mine.ids), 0) -
          give.concat(mine.dropped).reduce((s, id) => s + worth(id, o.me.active), 0);
        const theirValue = raw(give) - raw(get) - raw(theirs.dropped);
        // With no starter gain, the value gain has to be clear, not day-to-day noise.
        const valueWin = myValue >= Math.max(cfg.minValueGain, cfg.minValueShare * raw(give));
        if (myGain <= 1e-9 && !valueWin) continue;
        const dynastyGain = o.strength(mine.ids)-myStarterBase;
        const balance = o.balance ? horizonBalance({...o.balance,value:o.value},
          {give,get,drops:mine.dropped,before:o.me.active,after:mine.ids,top,dynastyGain},cfg) : null;
        if(balance && !balance.allowed) continue;
        // Reward actual market value and a separate current-strength estimate, not just the
        // surplus-adjusted score. Convert relative current gain to the dynasty lineup scale.
        const myScore = myGain + cfg.valueWeight * myValue + (balance ?
          0.5*balance.marketDelta + 0.5*(balance.nowShare ?? 0)*myStarterBase : 0);
        if (myScore <= 0) continue;
        const theirScore = theirGain + cfg.valueWeight * theirValue;

        const afterTheirs = o.groupStrength(theirs.ids);
        const diff = (a, b) => Object.keys(a).map((g) => [g, a[g] - (b[g] || 0)]).filter(([, d]) => Math.abs(d) > 1e-9);
        found.push({
          partner: partner.id, give, get,
          myGain, myStarterGain: dynastyGain, theirGain, myValue, balance,
          myMarketDelta: raw(get) - raw(give) - raw(mine.dropped), theirValue, score: myScore + cfg.appeal * Math.max(0, theirScore),
          fairness: iGet / (eGive || 1), // > 1: you get more market value than you give (after any drop you'd make)
          fills,
          myChanges: diff(afterMine, myGroups), theirChanges: diff(afterTheirs, theirGroups),
          myDrop: mine.dropped, theirDrop: theirs.dropped,
          shape: myShape.changes, // [{ group, before, after, target }] for positions whose count changes
        });
      }
    }

    // Best first, spread across partners and across the players you'd give.
    found.sort((a, b) => b.score - a.score);
    const perPartner = new Map(), perPlayer = new Map(), out = [];
    const seen = new Set(); // one version of a deal: same partner and same headline players
    for (const t of found) {
      if ((perPartner.get(t.partner) || 0) >= cfg.perPartner) continue;
      const keys = [...t.get.map((id) => `${t.partner}:get:${id}`), ...t.give.map((id) => `${t.partner}:give:${id}`)];
      if (keys.some((k) => seen.has(k))) continue;
      keys.forEach((k) => seen.add(k));
      if (t.give.some((id) => (perPlayer.get(id) || 0) >= cfg.perPlayer)) continue;
      out.push(t);
      perPartner.set(t.partner, (perPartner.get(t.partner) || 0) + 1);
      for (const id of t.give) perPlayer.set(id, (perPlayer.get(id) || 0) + 1);
      if (out.length >= cfg.max) break;
    }
    return out;
  }

  // Analyze any user-built player package without suggestion filters or auto-drops.
  // Incoming players are counted as active until the user specifies otherwise in Sleeper.
  // All scoring functions are supplied by the sport; never mix market units and IDP/PPG.
  function evaluate(o, partnerId, giveIds, getIds, other = {}) {
    const partner = o.partners.find(p => String(p.id) === String(partnerId));
    const give = [...new Set(giveIds.map(String))], get = [...new Set(getIds.map(String))];
    if (!partner || (!give.length && !other.give) || (!get.length && !other.get) ||
      give.some(id => !o.me.all.includes(id)) || get.some(id => !partner.all.includes(id)) ||
      give.some(id => get.includes(id))) return null;
    const change = (team, out, incoming) => {
      const before = team.active, after = before.filter(id => !out.includes(id)).concat(incoming);
      return { before, after, open: Math.max(0, after.length - team.limit) };
    };
    const mine = change(o.me, give, get), theirs = change(partner, get, give);
    const sum = (ids, metric) => {
      const vals = ids.filter(metric.applies).map(metric.value);
      return { total: vals.reduce((s,v) => s + (Number.isFinite(v) ? v : 0), 0),
        unknown: vals.filter(v => !Number.isFinite(v)).length };
    };
    const rows = o.metrics.map(m => {
      const a = sum(give,m), b = sum(get,m);
      const line = (side) => {
        if (!m.lineup) return null;
        const before = m.lineup(side.before), after = m.lineup(side.after);
        const number = p => typeof p === "number" ? p : p.total;
        const a = Object.keys(before.assign || {}), b = Object.keys(after.assign || {});
        return {before:number(before), after:number(after), delta:number(after) - number(before),
          enter:b.filter(id=>!a.includes(id)), exit:a.filter(id=>!b.includes(id))};
      };
      return { key:m.key,label:m.label,unit:m.unit,market:!!m.market, give:a, get:b,
        mine:line(mine), theirs:line(theirs), coverage: {
          mine:sum(mine.after,m).unknown, theirs:sum(theirs.after,m).unknown,
          mineBefore:sum(mine.before,m).unknown,theirsBefore:sum(theirs.before,m).unknown
        }};
    });
    const market = o.metrics.find(m => m.market);
    const unpriced = !!(other.give || other.get);
    const playerPackageValued = market && give.length > 0 && get.length > 0 &&
      give.concat(get).every(id => market.applies(id) && Number.isFinite(market.value(id)) && market.value(id) > 0);
    let fairness = null;
    if (playerPackageValued && !unpriced) {
      const cfg = {...DEFAULTS,...o.options};
      const top = Math.max(1, ...o.me.all.concat(...o.partners.map(p => p.all)).filter(market.applies).map(id => market.value(id) || 0));
      const eff = ids => ids.reduce((sum,id) => sum + top * Math.pow(market.value(id)/top,cfg.premium),0);
      const a = eff(give), b = eff(get), gap = Math.abs(a-b)/Math.max(a,b);
      fairness = { gap, within: gap <= cfg.tolerance, favors: b > a ? "you" : a > b ? "them" : "neither" };
    }
    const marketRow=rows.find(r=>r.market);
    const playerBalance=playerPackageValued && o.balance && marketRow?.mine
      ? horizonBalance({...o.balance,value:id=>market.applies(id)?market.value(id)??0:0},
          {give,get,before:mine.before,after:mine.after,top:Math.max(1,...o.me.all.concat(...o.partners.map(p=>p.all)).filter(market.applies).map(id=>market.value(id)||0)),
            dynastyGain:marketRow.mine.delta},o.options)
      : null;
    // Keep a known player-only risk visible even when other assets are unpriced.
    // Never expose a whole-offer recommendation or fairness judgment for a partial package.
    const balance = unpriced ? null : playerBalance;
    return {give,get,mine,theirs,rows,fairness,balance,playerYouthRisk:!!playerBalance?.youthRisk,unpriced,protected:give.filter(o.protected),
      reserve:give.filter(id => !o.me.active.includes(id)).concat(get.filter(id => !partner.active.includes(id)))};
  }

  const api = { suggest, evaluate, horizonBalance, DEFAULTS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.TradeEngine = api;
})(typeof window !== "undefined" ? window : globalThis);
