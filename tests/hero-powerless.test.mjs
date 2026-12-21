import assert from "node:assert/strict";
import {test} from "node:test";
import {boundHeroFormPool,singleAbilityPool,traitBindingTags} from "../module/ability-bindings.js";
import {rollHeroOut} from "../module/hero-out.js";
import {basicDividedPool,heroCurrentFormPool} from "../module/sheets/hero-form-controls.js";
import {createInherentBoost} from "../module/inherent-boost.js";
import {bindPowerlessControls,isPowerlessMode,powerlessAbilityAllowed,powerlessView,preserveDefaultPowerSelection} from "../module/hero-powerless.js";

function hero() {
    const power=(id,aux,die)=>({id,name:id,type:"power",system:{aux,dieType:die,selected:id==="Flight"?"power":false}});
    const flight=power("Flight","main","d12"), armor=power("Armor","main","d8"), beam=power("Beam","green2","d12");
    const quality={id:"Kind",name:"Kind",type:"quality",system:{dieType:"d8",selected:"quality"}};
    const principle={id:"Principle",type:"ability",name:"Principle of Protection",flags:{scrpg:{category:"Principle of Protection"}},
        system:{type:"A",gameText:"Overcome using [power].",traitBindings:[{key:"power:0",itemId:"Armor"}]}};
    principle.system.traitBindings[0].key=traitBindingTags(principle.system.gameText)[0].key;
    const attack={id:"Attack",type:"ability",name:"Punch",system:{type:"A"}};
    const boost={id:"Boost",type:"ability",name:"Setup",system:{type:"I"},flags:{scrpg:{abilityGrant:{kind:"boost",amount:1}}}};
    const items=new Map([flight,armor,beam,quality,principle,attack,boost].map(item=>[item.id,item]));
    items.filter=fn=>[...items.values()].filter(fn);
    const actor={type:"hero",isOwner:true,items,
        flags:{scrpg:{powerlessSelectedPower:"Flight",powerlessPowers:{d6:"Flight",d10:"Armor"}}},
        system:{modular:true,powerless:true,mode:"green2",firstDie:"d12",firstDieName:"Beam",firstPrinciple:{name:"Principle of Protection"},
            secondDie:"d8",secondDieName:"Kind",thirdDie:"d6",thirdDieName:"Green"},
        async update(patch){for(const [path,value] of Object.entries(patch)) {
            const keys=path.split("."), leaf=keys.pop();
            keys.reduce((obj,key)=>obj[key]??={},this)[leaf]=value;
        }}};
    return {actor,principle,attack,boost,flight,armor};
}

test("only active optional Modular Green #2 uses retained Powers and permits Principle rolls",async()=>{
    const {actor,principle,attack,boost,flight,armor}=hero();
    const warnings=[];
    globalThis.ui={notifications:{warn:msg=>warnings.push(msg)}};
    try {
        assert.equal(isPowerlessMode(actor),true);
        assert.equal(powerlessAbilityAllowed(actor,{...principle,flags:{scrpg:{category:"Another archetype"}}}),false);
        assert.equal(powerlessAbilityAllowed(actor,principle),true);
        assert.deepEqual(basicDividedPool(actor),{formula:"{d6,d8,d6}",names:["Flight","Kind","Green"]});
        assert.deepEqual(heroCurrentFormPool(actor).slots[0].traits.map(x=>x.id),["Flight","Armor"]);
        assert.equal((await boundHeroFormPool(actor,principle,heroCurrentFormPool(actor))).formula,"{d10,d8,d6}");
        assert.equal((await singleAbilityPool(actor,principle,{die:"power"},()=>heroCurrentFormPool(actor))).formula,"d10");
        assert.equal(await boundHeroFormPool(actor,attack,heroCurrentFormPool(actor)),null);
        assert.equal(await rollHeroOut(actor),null);
        assert.deepEqual(await createInherentBoost(actor,boost),{reason:"powerless"});
        assert.match(warnings.join(),/Only Principle abilities/);
        assert.equal(flight.system.dieType,"d12");
        assert.equal(armor.system.dieType,"d8");
        assert.equal(preserveDefaultPowerSelection(actor,"main"),true);
        actor.system.mode="main";
        assert.equal(isPowerlessMode(actor),false);
        assert.equal(powerlessAbilityAllowed(actor,attack),true);
        assert.deepEqual(basicDividedPool(actor),{});
        actor.system = {...actor.system,modular:false,formchanger:true,mode:"green2"};
        assert.equal(isPowerlessMode(actor),false);
        assert.equal(powerlessView({actor}).enabled,false);
        assert.equal(powerlessAbilityAllowed(actor,attack),true);
        actor.system = {...actor.system,modular:true,formchanger:false,powerless:false};
        assert.equal(isPowerlessMode(actor),false);
    } finally {delete globalThis.ui;}
});

test("Auxiliary handlers reject duplicate/nondefault IDs, recover stale ratings, and select without modifying the underlying dice",async()=>{
    const {actor}=hero();
    const hooks=new Map(),warnings=[];
    globalThis.ui={notifications:{warn:msg=>warnings.push(msg)}};
    const sheet={actor,isEditable:true,render(){}};
    bindPowerlessControls(sheet,{addEventListener:(key,fn)=>hooks.set(key,fn)});
    async function send(kind, key, value) {
        const control={dataset:{[key]:value===undefined?"Armor":"d10"},value};
        hooks.get(kind)({target:{closest:()=>control},preventDefault(){}});
        await new Promise(resolve=>setImmediate(resolve));
    }
    try {
        await send("change","powerlessAssign","Flight");
        assert.equal(actor.flags.scrpg.powerlessPowers.d10,"Armor");
        assert.match(warnings.at(-1),/different/);
        await send("change","powerlessAssign","Beam");
        assert.equal(actor.flags.scrpg.powerlessPowers.d10,"Armor");
        actor.flags.scrpg.powerlessPowers.d10="deleted";
        assert.equal(powerlessView(sheet).ready,false);
        assert.equal(basicDividedPool(actor),null);
        await send("change","powerlessAssign","Armor");
        await send("click","powerlessSelect");
        assert.equal(actor.flags.scrpg.powerlessSelectedPower,"Armor");
        assert.equal(basicDividedPool(actor).formula,"{d10,d8,d6}");
        assert.equal(actor.items.get("Armor").system.dieType,"d8");
    } finally {delete globalThis.ui;}
});
