"use strict";
const assert = require("node:assert/strict");
const Trade = require("../js/trades.js");
const roster = (id,all,active=all,limit=2) => ({id,all,active,limit});
const values = {a:100,b:90,c:30,d:50,ir:80,unknown:null};
const metric = {key:"market",label:"Dynasty",unit:"value",market:true,applies:()=>true,value:id=>values[id],
  lineup:ids=>{const picks=ids.filter(id=>values[id]>0).sort((a,b)=>values[b]-values[a]).slice(0,2);return {total:picks.reduce((s,id)=>s+values[id],0),assign:Object.fromEntries(picks.map((id,i)=>[id,i]))};}};
const o={me:roster(1,["a","b","ir"],["a","b"]),partners:[roster(2,["c","d"]),roster(3,["unknown"])],protected:id=>id==="a",metrics:[metric]};
assert.equal(Trade.evaluate(o,2,["c"],["d"]),null,"rejects wrong ownership");
assert.equal(Trade.evaluate(o,1,["a"],["b"]),null,"rejects own team");
assert.equal(Trade.evaluate(o,2,["a"],[]),null,"incomplete trade");
const t=Trade.evaluate(o,"2",["a","a"],["c","d"]);
assert.deepEqual(t.give,["a"],"duplicates count once");
assert.equal(t.mine.open,1,"capacity before cuts");
assert.equal(t.theirs.open,0);
assert.equal(t.rows[0].give.total,100);
assert.equal(t.rows[0].get.total,80);
assert.equal(t.rows[0].mine.delta,-50);
assert.deepEqual(t.rows[0].mine.enter,["d"]);
assert.deepEqual(t.protected,["a"]);
assert.ok(t.fairness && !t.fairness.within && t.fairness.favors==="them");
assert.equal(Trade.evaluate(o,2,["ir"],["d"]).mine.open,1,"outgoing reserve doesn't empty active slot");
assert.deepEqual(Trade.evaluate(o,2,["ir"],["d"]).reserve,["ir"]);
assert.equal(Trade.evaluate(o,3,["a"],["unknown"]).fairness,null,"unvalued assets never treated as zero-price fairness");
const pick=Trade.evaluate(o,2,["a"],[],{get:"2027 first"});
assert.equal(pick.fairness,null);
assert.equal(pick.unpriced,true);
assert.equal(pick.mine.open,0);
assert.deepEqual(o.me.active,["a","b"],"pure, no mutation");

// Real snapshot adapters: include reserve players, honor ownership, separate IDP from offense,
// evaluate current availability independently from dynasty, and compare exact legal assignments.
global.window=global;
require("../data/home.js");
require("../data/nfl/players.js");require("../data/nfl/values.js");require("../data/nfl/idp.js");
require("../data/nba/players.js");require("../data/nba/rankings.js");require("../data/nba/keeper.js");
const NFL=require("../nfl/analysis.js"),NBA=require("../nba/analysis.js");
for(const h of HOME_LEAGUES){
  require("../data/leagues/"+h.id+".js");
  const snap=LEAGUE_SNAPSHOTS[h.id],nfl=h.sport==="nfl",my=nfl?2:1;
  const res=nfl?NFL.analyze({...snap,players:SLEEPER_PLAYERS_NFL},DYNASTY_VALUES,IDP_DATA,my,{winNow:0.8}):
    NBA.analyze({...snap,players:SLEEPER_PLAYERS_NBA},HB_RANKINGS.players,my,{keeper:HB_KEEPER.players});
  const m=res.tradeAnalyzer, mine=snap.rosters.find(r=>r.roster_id===my);
  assert.deepEqual(m.me.all.slice().sort(),mine.players.map(String).sort());
  const p=m.partners[0],a=m.me.active.find(id=>m.metrics[0].applies(id)&&m.metrics[0].value(id)>0);
  const b=p.active.find(id=>m.metrics[0].applies(id)&&m.metrics[0].value(id)>0);
  const q=Trade.evaluate(m,p.id,[a],[b]);
  assert.ok(q.fairness);
  assert.equal(q.rows[0].give.total,m.metrics[0].value(a));
  for(const r of q.rows) assert.ok(Number.isFinite(r.mine.delta)&&Number.isFinite(r.theirs.delta));
  if(nfl){
    assert.equal(m.metrics[0].value(a),res.info[a].dynasty,"market is raw dynasty, not win-now blend");
    const def=m.me.all.find(id=>res.info[id].domain==="idp");
    assert.equal(Trade.evaluate(m,p.id,[def],[b]).fairness,null,"mixed IDP and offense never compared as one market");
    const injured=Object.values(res.info).find(x=>x.unavailable&&x.domain==="off"&&x.dynasty>0);
    if(injured){assert.equal(m.metrics[1].value(injured.id),0);assert.ok(m.metrics[0].value(injured.id)>0);}
  } else {
    const lineup=m.metrics[0].lineup(m.me.active);
    assert.equal(new Set(Object.keys(lineup.assign)).size,Object.keys(lineup.assign).length);
    assert.ok(Object.keys(lineup.assign).length<=res.slots.length);
  }
}
console.log("Trade analyzer package, eligibility, availability and real-roster tests passed");
