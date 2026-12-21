import assert from "node:assert/strict";
import {test} from "node:test";
import {basicDividedPool,bindDividedControls,heroAuxFormView,heroCurrentFormPool,validateHeroMechanicSources} from "../module/sheets/hero-form-controls.js";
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

test("owned unlinked token sheet can enable and choose Divided mode, switch modes, and pick live trait slots",async()=>{
    const p1=item("Flight","power","d10"), p2=item("Speed","power","d8"), q1=item("Insight","quality","d6");
    const actor={type:"hero",isToken:true,isOwner:true,items:new Map([p1,p2,q1].map(it=>[it.id,it])),
        system:{modular:true,mode:"yellow1",scene:"green",wounds:{value:25},health:{redHigh:5,yellowHigh:15},statusDie:{green:"d6"}},
        flags:{scrpg:{}}, async update(patch) {
            for (const [path,value] of Object.entries(patch)) {
                const keys=path.split(".");
                const key=keys.pop();
                const parent=keys.reduce((scope,k)=>scope[k]??={},this);
                if (key.startsWith("-=")) delete parent[key.slice(2)];
                else parent[key]=value;
            }
        }};
    const hooks=new Map(), warnings=[];
    globalThis.ui={notifications:{warn:msg=>warnings.push(msg)}};
    const sheet={actor,isEditable:true,render(){}};
    bindDividedControls(sheet,{addEventListener:(key,fn)=>hooks.set(key,fn)});
    async function change(name,dataset={},checked=true,value="") {
        hooks.get("change")({target:{matches:s=>s===name,dataset,checked,value}});
        await new Promise(resolve=>setImmediate(resolve));
    }
    async function clickFirst(id) {
        hooks.get("click")({target:{closest:s=> s==="[data-divided-trait-select]" ? {
            dataset:{dividedTraitSelect:"first",traitId:id},getAttribute:()=>"false"} : null},preventDefault(){}});
        await new Promise(resolve=>setImmediate(resolve));
    }
    try {
        await change("[data-aux-enable-divided]");
        assert.equal(actor.system.modular,false);
        assert.equal(actor.system.mode,"main");
        assert.equal(heroAuxFormView(sheet).heroDivided.editable,true);
        await change("[data-divided-mechanic]",{dividedMechanic:"dividedPsyche"});
        assert.deepEqual(heroAuxFormView(sheet).heroDivided.choices.map(x=>x.checked),[true,false]);
        assert.deepEqual(heroAuxFormView(sheet).heroDivided.combatColumns.map(x=>x.type),["power","power"]);
        await clickFirst(q1.id);
        assert.match(warnings.at(-1),/isn't available/);
        await clickFirst(p1.id);
        await change("[data-divided-slot]",{dividedSlot:"second"},false,p2.id);
        assert.deepEqual(basicDividedPool(actor),{formula:"{d10,d8,d6}",names:["Flight","Speed","green"]});
        assert.equal(heroAuxFormView(sheet).heroDivided.combatColumns[0].traits[0].selected,true);
        await change("[data-divided-mechanic]",{dividedMechanic:"splitForm"});
        assert.deepEqual(heroAuxFormView(sheet).heroDivided.choices.map(x=>x.checked),[false,true]);
        await change("[data-aux-enable-divided]",{},false);
        assert.equal(heroAuxFormView(sheet).heroAuxCombat,false);
        assert.equal(actor.flags.scrpg.dividedMechanic,undefined);
    } finally {delete globalThis.ui;}
});
