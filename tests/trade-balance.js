"use strict";
const assert=require("node:assert/strict");
const T=require("../js/trades.js");
const vals={y1:4000,y2:3500,old:7050,star:7200,smaller:6900,upgrade:7900,drop:400,bench:5100,prime1:4000,prime2:3500};
const phases={y1:"young",y2:"young",old:"veteran",star:"prime",smaller:"prime",upgrade:"prime",drop:"prime",bench:"prime",prime1:"prime",prime2:"prime"};
const now={y1:3,y2:3,old:10,star:10,smaller:10,upgrade:10,drop:1,bench:30,prime1:3,prime2:3};
const score=ids=>ids.map(id=>now[id]||0).sort((a,b)=>b-a).slice(0,2).reduce((a,b)=>a+b,0);
const config=(capacity=5)=>({value:id=>vals[id],phase:id=>phases[id],current:id=>now[id],nowStrength:score,capacity,slots:2,nowLabel:"test"});
const check=(give,get,opts={})=>{
  const before=give.concat("bench",opts.drops||[]);
  const after=before.filter(id=>!give.concat(opts.drops||[]).includes(id)).concat(get);
  return T.horizonBalance(config(opts.capacity),{give,get,before,after,top:10000,dynastyGain:opts.gain??500,drops:opts.drops||[]});
};
const youth=check(["y1","y2"],["old"],{capacity:4});
assert.ok(youth.youthRisk&&!youth.allowed,"even a meaningful now improvement cannot justify selling two promising youth for older asset at loss");
const consolidate=check(["prime1","prime2"],["star"]);
assert.ok(consolidate.allowed && consolidate.marketDelta===-300 && consolidate.nowShare>0.025,"modest loss permitted for better present and dynasty starters");
assert.equal(check(["prime1","prime2"],["smaller"]).allowed,false,"8% loss not permitted on deep roster");
assert.ok(check(["prime1","prime2"],["smaller"],{capacity:4}).allowed,"greater room for a shallow-league consolidation");
assert.equal(check(["prime1","prime2"],["star"],{gain:0}).allowed,false,"requires improved dynasty lineup");
assert.equal(check(["prime1","prime2"],["star"],{drops:["drop"]}).allowed,false,"required cuts increase actual cost");
const unknown=now.star;now.star=null;
assert.equal(check(["prime1","prime2"],["star"]).allowed,false,"missing current data never justifies losing market value");
now.star=unknown;
const noGain=now.star;now.star=3;
assert.equal(check(["prime1","prime2"],["star"]).allowed,false,"not enough current improvement");
now.star=noGain;
assert.ok(check(["prime1","prime2"],["upgrade"]).allowed,"a better market package need not pay a dynasty tax");
const weaken=check(["star"],["prime1","prime2"],{gain:-500,capacity:4});
assert.equal(weaken.allowed,false,"shallow league does not turn an elite starter into worse starters for small raw gain");
// Manual trade analyzer: adding an unpriced pick or FAAB must not hide a
// known youth risk or turn the incomplete package into an endorsement.
const roster=(id,all)=>({id,all,active:all,limit:5});
const market={key:"market",market:true,applies:()=>true,value:id=>vals[id],
  lineup:ids=>({total:ids.map(id=>vals[id]||0).sort((a,b)=>b-a).slice(0,2).reduce((a,b)=>a+b,0)})};
const model={me:roster(1,["y1","y2","bench"]),partners:[roster(2,["old","star","upgrade"])],
  balance:config(),protected:()=>false,metrics:[market]};
const plain=T.evaluate(model,2,["y1","y2"],["old"]);
assert.ok(plain.playerYouthRisk && plain.balance.youthRisk && !plain.balance.allowed && plain.fairness);
for(const other of [{get:"2027 first"},{give:"$10 FAAB"},{get:"2027 first",give:"$10 FAAB"}]){
  const partial=T.evaluate(model,2,["y1","y2"],["old"],other);
  assert.equal(partial.playerYouthRisk,true);
  assert.equal(partial.fairness,null);
  assert.equal(partial.balance,null);
  assert.equal(partial.unpriced,true);
  assert.deepEqual(partial.rows,plain.rows,"prices of known players unchanged");
}
assert.equal(T.evaluate(model,2,["y1"],[],{get:"2027 first"}).playerYouthRisk,false);
assert.equal(T.evaluate(model,2,["y1","y2"],["star"],{get:"$5 FAAB"}).playerYouthRisk,false);
console.log("Dynasty trade balance guardrails passed");
