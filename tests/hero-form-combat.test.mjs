import assert from "node:assert/strict";
import {test} from "node:test";
import {basicDividedPool,heroCurrentFormPool,validateHeroMechanicSources} from "../module/sheets/hero-form-controls.js";
import {boundHeroFormPool} from "../module/ability-bindings.js";

const item=(id,type,dieType,extra={})=>({id,type,name:id,system:{dieType,...extra}});
test("basic and ability Rolls use the live Divided slots; wrong-form bindings never change",async()=>{
    const p1=item("Flight","power","d10"),p2=item("Speed","power","d8");
    const q1=item("Insight","quality","d6"),q2=item("History","quality","d4");
    const source=item("Divided Psyche","ability",null,{aux:"green",type:"I"});
    const ability=item("Wingbeat","ability",null,{gameText:"Attack using [Power].",traitBindings:[{key:"power:0",itemId:p1.id}]});
    const warnings=[];
    globalThis.ui={notifications:{warn:msg=>warnings.push(msg)}};
    const items=new Map([source,ability,p1,p2,q1,q2].map(doc=>[doc.id,doc]));
    items.filter=fn=>Array.from(items.values()).filter(fn);
    const actor={type:"hero",isOwner:true,items,system:{divided:true,poweredMode:true,thirdDie:"d6",thirdDieName:"Green"},
        flags:{scrpg:{dividedRollPicks:{heroic:{first:p1.id,second:p2.id},civilian:{first:q1.id,second:q2.id}}}}};
    ability.parent=actor;
    const {traitBindingTags}=await import("../module/ability-bindings.js");
    ability.system.traitBindings[0].key=traitBindingTags(ability.system.gameText)[0].key;
    assert.deepEqual(basicDividedPool(actor),{formula:"{d10,d8,d6}",names:["Flight","Speed","Green"]});
    assert.deepEqual(await boundHeroFormPool(actor,ability,heroCurrentFormPool(actor)),basicDividedPool(actor));
    actor.system.poweredMode=false;
    actor.system.civilianMode=true;
    assert.deepEqual(basicDividedPool(actor),{formula:"{d6,d4,d6}",names:["Insight","History","Green"]});
    assert.equal(await boundHeroFormPool(actor,ability,heroCurrentFormPool(actor)),null);
    assert.match(warnings.at(-1),/unavailable/);
    assert.equal(ability.system.traitBindings[0].itemId,p1.id);
    assert.throws(()=>validateHeroMechanicSources(actor,[item("Split Form","ability",null,{aux:"green",type:"I"})]),/not both/);
});

