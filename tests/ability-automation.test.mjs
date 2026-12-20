import {test} from "node:test";
import assert from "node:assert/strict";
import {abilityAutomationPlan,abilityChoiceFields,calculatedAbilityEffects,settleAbilityEffects} from "../module/ability-automation.js";
import {parseAbilityEffects} from "../module/ability-effects.js";
import {boundAbilityPool,singleAbilityPool} from "../module/ability-bindings.js";
import {TaskCheck} from "../module/dice.js";

const ability=(gameText,automation)=>({id:"action",name:"Storm Burst",type:"ability",system:{type:"A",gameText,traitBindings:[]},
    flags:{scrpg:{abilityAutomation:automation}}});

test("verified Mid default, independent effects, combined ranks and authored overrides",()=>{
    const plan=abilityAutomationPlan(ability("Attack + Boost with Min."),parseAbilityEffects);
    assert.deepEqual(calculatedAbilityEffects(plan,[10,6,2]).map(({kind,amount})=>[kind,amount]),[["damage",6],["boost",1]]);
    const combined=abilityAutomationPlan(ability("Attack with Max+Mid."),parseAbilityEffects);
    assert.equal(calculatedAbilityEffects(combined,[10,6,2])[0].amount,16);
    assert.equal(calculatedAbilityEffects(combined,[10,6,2],1),null);
    assert.equal(abilityAutomationPlan(ability("If a rival falls, Attack with Max."),parseAbilityEffects),null);
    assert.equal(abilityAutomationPlan(ability("Attack.",{mode:"manual"}),parseAbilityEffects),null);
    const explicit=abilityAutomationPlan(ability("Custom text",{mode:"custom",die:"d8",effects:[{kind:"damage",ranks:[]}]}),parseAbilityEffects);
    assert.equal(calculatedAbilityEffects(explicit,[7])[0].amount,7);
    assert.equal(calculatedAbilityEffects(explicit,[7,6,3]),null);
    const choice=abilityAutomationPlan(ability("Attack using either Min or Max."),parseAbilityEffects);
    assert.equal(abilityChoiceFields(choice)[0].key,"effect0");
    assert.equal(settleAbilityEffects(choice,{effect0:"9"}),null);
    assert.equal(calculatedAbilityEffects(settleAbilityEffects(choice,{effect0:"1"}),[10,6,2])[0].amount,10);
});

test("unbound traits and a ranked option share one picker; Status is current and explicit roll stays one die",async()=>{
    const power={id:"p",name:"Wind",type:"power",system:{dieType:"d10"}};
    const quality={id:"q",name:"Reason",type:"quality",system:{dieType:"d8"}};
    const alternate={id:"other",name:"Might",type:"power",system:{dieType:"d6"}};
    const action=ability("Attack using either Min or Max.");
    const items=[power,quality,alternate,action];
    items.get=id=>items.find(item=>item.id===id);
    const hero={type:"hero",items,isOwner:true,system:{firstDie:"d4",secondDie:"d4",thirdDie:"d6",thirdDieName:"Green"}};
    let dialogs=0;
    globalThis.ui={notifications:{warn:msg=>assert.fail(msg)}};
    globalThis.foundry={applications:{api:{DialogV2:{input:async req=>{
        dialogs++;
        assert.match(req.content,/name="effect0"/);
        assert.match(req.content,/name="power"/);
        assert.match(req.content,/Current Status: d6/);
        return {power:"p",effect0:"1"};
    }}}}};
    try {
        const pool=await boundAbilityPool(hero,action,null,abilityAutomationPlan(action,parseAbilityEffects));
        assert.equal(pool.formula,"{d10,d8,d6}");
        assert.deepEqual(pool.abilityPlan.effects[0].ranks,["max"]);
        assert.equal(dialogs,1);
        const authored=ability("Roll only your Status die. Attack using the result.");
        items[3]=authored;
        const single=await singleAbilityPool(hero,authored,abilityAutomationPlan(authored,parseAbilityEffects));
        assert.equal(single.formula,"d6");
        assert.deepEqual(single.names,["Green"]);
        assert.equal(dialogs,1);
    } finally {delete globalThis.foundry;delete globalThis.ui;}
});

test("the roll pipeline rolls once and posts one ready card per supported effect",async()=>{
    const rolls=[],posts=[];
    globalThis.game={settings:{get:()=>false}};
    globalThis.document={createElement:()=>({textContent:"",append(){},get outerHTML(){return "<p>"+this.textContent+"</p>";}})};
    globalThis.foundry={dice:{Roll:class {
        constructor(formula){rolls.push(formula);this.dice=[{total:6,faces:8},{total:2,faces:4},{total:10,faces:12}];}
        async evaluate(){return this;}
        async toMessage(data){posts.push(data);return {id:"stormroll",speaker:data.speaker,getFlag:()=>undefined,whisper:[]};}
    }},applications:{handlebars:{renderTemplate:async()=>"<p>Dice</p>"}},
    documents:{ChatMessage:{getSpeaker:()=>({}),createDocuments:async docs=>posts.push(...docs)}}};
    const item=ability("Attack + Boost with Min.");
    try {
        await TaskCheck({type:"hero",system:{},items:[]},{formula:"{d12,d8,d4}",names:[],effectKinds:["damage","boost"],
            effectLabel:item.name,abilityPlan:abilityAutomationPlan(item,parseAbilityEffects)});
        assert.deepEqual(rolls,["{d12,d8,d4}"]);
        assert.deepEqual(posts.slice(1).map(p=>[p.flags.scrpg.combatEffect.kind,p.flags.scrpg.combatEffect.amount,
            p.flags.scrpg.combatEffectRoll]),[["damage",6,"stormroll"],["boost",1,"stormroll"]]);
    } finally {for(const key of ["game","document","foundry"]) delete globalThis[key];}
});

test("authored roll-time choices use the same runtime as inferred choices, without guessing",()=>{
    const action=ability("Manual judgment still applies.",{mode:"custom",die:"pool",
        effects:[{kind:"damage",ranks:[],choices:[["min","max"],["mid"]]},{kind:"boost",ranks:["min"]}]});
    const plan=abilityAutomationPlan(action,()=>assert.fail("Custom must not infer from prose."));
    assert.deepEqual(abilityChoiceFields(plan)[0].options,[{id:"0",label:"Min + Max"},{id:"1",label:"Mid"}]);
    assert.equal(settleAbilityEffects(plan,{}),null);
    assert.deepEqual(calculatedAbilityEffects(settleAbilityEffects(plan,{effect0:"0"}),[10,6,2]).map(x=>x.amount),[12,1]);
    assert.deepEqual(calculatedAbilityEffects(settleAbilityEffects(plan,{effect0:"1"}),[10,6,2]).map(x=>x.amount),[6,1]);
    assert.equal(abilityAutomationPlan(ability("Custom",{mode:"custom",die:"pool",effects:[
        {kind:"damage",ranks:[],choices:[["max","min"],["min","max"]]}]}),parseAbilityEffects),null);
});
